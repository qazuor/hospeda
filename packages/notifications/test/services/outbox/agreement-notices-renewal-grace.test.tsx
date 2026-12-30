import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingGraceReminderRenderers } from '../../../src/services/outbox/billing-grace-reminder-renderers.js';
import { createBillingRenewalRenderers } from '../../../src/services/outbox/billing-renewal-renderers.js';
import { createBillingSignupRenderers } from '../../../src/services/outbox/billing-signup-renderers.js';
import { row } from './outbox-batch.harness.js';

const siteUrl = 'https://hospeda.test';
const renderers = {
    ...createBillingRenewalRenderers({ siteUrl }),
    ...createBillingGraceReminderRenderers({ siteUrl }),
    ...createBillingSignupRenderers({ siteUrl })
};
const agreement = {
    tradeName: 'Acuerdo Costa',
    lines: [
        { vertical: 'accommodation', planName: 'Costa Pro' },
        { vertical: 'venue', planName: 'Noche Plus' }
    ]
};

// 2027-01-10T02:00Z is 2027-01-09 23:00 in Argentina: every instant-based notice
// names the market-local day (the 9th), never the UTC day (the 10th).
const localDates = {
    es: '9 de enero de 2027',
    en: 'January 9, 2027',
    pt: '9 de janeiro de 2027'
} as const;
const renewalDates = {
    es: '10 de enero de 2027',
    en: 'January 10, 2027',
    pt: '10 de janeiro de 2027'
} as const;

function payload(template: string, locale: 'es' | 'en' | 'pt', accountUnclaimed: boolean) {
    const common = { subscriptionId: 'payer-id', locale, agreement, accountUnclaimed };
    if (template === 'billing.renewal-upcoming')
        return {
            ...common,
            renewalDate: '2027-01-10',
            daysBefore: 5,
            paymentMethod: 'CARD'
        };
    if (template === 'billing.grace-started')
        return { ...common, graceEndsAt: '2027-01-10T02:00:00.000Z' };
    if (template === 'billing.grace-reminder')
        return {
            ...common,
            graceEndsAt: '2027-01-10T02:00:00.000Z',
            daysBefore: 3,
            deadlinesVersion: 2,
            paymentMethod: 'CARD'
        };
    return {
        ...common,
        serviceEndsAt: '2027-01-10T02:00:00.000Z',
        daysRemaining: 5
    };
}

function expectedDate(template: string, locale: 'es' | 'en' | 'pt'): string {
    return template === 'billing.renewal-upcoming' ? renewalDates[locale] : localDates[locale];
}

describe('HOS-3546 agreement renewal and grace notices', () => {
    for (const template of [
        'billing.renewal-upcoming',
        'billing.grace-started',
        'billing.grace-reminder',
        'billing.access-ending'
    ]) {
        it.each([
            ['es', 'Alojamiento', 'Comer y salir'],
            ['en', 'Accommodation', 'Food &amp; nightlife'],
            ['pt', 'Hospedagem', 'Comer e sair']
        ] as const)(`${template} renders two public lines and the date in %s`, (locale, first, second) => {
            const result = renderers[template]!({
                row: row({ template, payload: payload(template, locale, false) })
            });
            const html = renderToStaticMarkup(result.react);
            expect(html).toContain('Acuerdo Costa');
            expect(html).toContain(first);
            expect(html).toContain(second);
            expect(html).toContain('Costa Pro');
            expect(html).toContain('Noche Plus');
            expect(html).toContain(expectedDate(template, locale));
            expect(html).toContain(`/${locale}/mi-cuenta/suscripcion/`);
        });

        it(`${template} replaces My account for an unclaimed customer`, () => {
            const result = renderers[template]!({
                row: row({ template, payload: payload(template, 'es', true) })
            });
            const html = renderToStaticMarkup(result.react);
            expect(html).toContain(
                'Para administrarlo online, activá tu cuenta con el link que te enviamos.'
            );
            expect(html).not.toContain('/mi-cuenta/');
        });

        it(`${template} still renders a row enqueued before the unclaimed flag existed`, () => {
            const { accountUnclaimed: _flag, ...old } = payload(template, 'es', false);
            const html = renderToStaticMarkup(
                renderers[template]!({ row: row({ template, payload: old }) }).react
            );
            expect(html).toContain('/es/mi-cuenta/suscripcion/');
        });
    }

    it('names the agreement, not the business, in the access-ending and grace copy', () => {
        const textOf = (template: string, extra: Record<string, unknown> = {}) =>
            renderToStaticMarkup(
                renderers[template]!({
                    row: row({
                        template,
                        payload: { ...payload(template, 'es', false), ...extra }
                    })
                }).react
            );
        expect(textOf('billing.access-ending')).toContain(
            'Tu acuerdo de Acuerdo Costa sigue activo hasta el'
        );
        const manual = textOf('billing.grace-reminder', {
            paymentMethod: 'MANUAL',
            lastPayableDay: '2027-01-10'
        });
        expect(manual).toContain(
            'Después de ese día, lo que incluye tu acuerdo deja de estar activo.'
        );
        expect(manual).toContain('Podés pagarlo por transferencia.');
        expect(manual).not.toContain('antes de esa fecha');
        expect(manual).not.toContain('publicaciones');
    });

    it('keeps rendering the legacy renewal payload', () => {
        const result = renderers['billing.renewal-upcoming']!({
            row: row({
                template: 'billing.renewal-upcoming',
                payload: {
                    subscriptionId: 'legacy',
                    planName: 'Plan premium',
                    renewalDate: '2027-01-10',
                    daysBefore: 5,
                    paymentMethod: 'CARD'
                }
            })
        });
        const html = renderToStaticMarkup(result.react);
        expect(html).toContain('Tu plan Plan premium se renueva');
        // An ordinary subscription has no unclaimed variant: its account link never leaves.
        expect(html).toContain('/mi-cuenta/');
        expect(html).not.toContain('activá tu cuenta');
    });

    it('renders the plural grace reminder (days: 3)', () => {
        const html = renderToStaticMarkup(
            renderers['billing.grace-reminder']!({
                row: row({
                    template: 'billing.grace-reminder',
                    payload: payload('billing.grace-reminder', 'es', false)
                })
            }).react
        );
        expect(html).toContain('Tenés 3 días para pagar');
        expect(html).not.toContain('Tenés 1 día para pagar');
    });

    it('renders the singular grace reminder (days: 1) in the three locales', () => {
        const expected = {
            es: 'Tenés 1 día para pagar',
            en: 'You have 1 day to pay',
            pt: 'Você tem 1 dia para pagar'
        } as const;
        for (const [locale, copy] of Object.entries(expected) as ['es' | 'en' | 'pt', string][]) {
            const html = renderToStaticMarkup(
                renderers['billing.grace-reminder']!({
                    row: row({
                        template: 'billing.grace-reminder',
                        payload: {
                            ...payload('billing.grace-reminder', locale, false),
                            daysBefore: 1
                        }
                    })
                }).react
            );
            expect(html).toContain(copy);
        }
    });

    it('renders the MANUAL renewal with a formatted lastPayableDay and howToPay', () => {
        const html = renderToStaticMarkup(
            renderers['billing.renewal-upcoming']!({
                row: row({
                    template: 'billing.renewal-upcoming',
                    payload: {
                        ...payload('billing.renewal-upcoming', 'es', false),
                        paymentMethod: 'MANUAL',
                        lastPayableDay: '2027-01-10',
                        howToPay: 'Transferí a la cuenta informada.'
                    }
                })
            }).react
        );
        expect(html).toContain('se abre el 1');
        expect(html).toContain('hasta el 10 de enero de 2027');
        expect(html).toContain('Transferí a la cuenta informada.');
        expect(html).not.toContain('El próximo cobro de');
    });

    const manualRenewal = (howToPay: string) =>
        renderToStaticMarkup(
            renderers['billing.renewal-upcoming']!({
                row: row({
                    template: 'billing.renewal-upcoming',
                    payload: {
                        ...payload('billing.renewal-upcoming', 'es', false),
                        paymentMethod: 'MANUAL',
                        lastPayableDay: '2027-01-10',
                        howToPay
                    }
                })
            }).react
        );

    it('keeps the line break of a two-line MANUAL howToPay', () => {
        expect(manualRenewal('Alias: costa.sur\nTitular: Hospeda')).toContain(
            'Alias: costa.sur<br/>Titular: Hospeda'
        );
    });

    it('escapes HTML carried by the MANUAL howToPay value', () => {
        const html = manualRenewal('<a href="https://evil.test">Pagar</a>');
        expect(html).toContain('&lt;a href=&quot;https://evil.test&quot;&gt;Pagar&lt;/a&gt;');
        expect(html).not.toContain('<a href="https://evil.test">');
    });

    it('falls back to the team-sends-data copy when MANUAL howToPay is empty', () => {
        const html = renderToStaticMarkup(
            renderers['billing.renewal-upcoming']!({
                row: row({
                    template: 'billing.renewal-upcoming',
                    payload: {
                        ...payload('billing.renewal-upcoming', 'es', false),
                        paymentMethod: 'MANUAL',
                        lastPayableDay: '2027-01-10'
                    }
                })
            }).react
        );
        expect(html).toContain(
            'El equipo de Hospeda te envía por correo los datos para transferir.'
        );
    });

    it('rejects a MANUAL renewal without lastPayableDay', () => {
        expect(() =>
            renderers['billing.renewal-upcoming']!({
                row: row({
                    template: 'billing.renewal-upcoming',
                    payload: {
                        ...payload('billing.renewal-upcoming', 'es', false),
                        paymentMethod: 'MANUAL'
                    }
                })
            })
        ).toThrow();
    });

    it('renders the MANUAL grace reminder naming the lastPayableDay', () => {
        const html = renderToStaticMarkup(
            renderers['billing.grace-reminder']!({
                row: row({
                    template: 'billing.grace-reminder',
                    payload: {
                        ...payload('billing.grace-reminder', 'es', false),
                        paymentMethod: 'MANUAL',
                        lastPayableDay: '2027-04-10'
                    }
                })
            }).react
        );
        expect(html).toContain('hasta el 10 de abril de 2027');
    });

    it('rejects a MANUAL grace reminder without lastPayableDay', () => {
        expect(() =>
            renderers['billing.grace-reminder']!({
                row: row({
                    template: 'billing.grace-reminder',
                    payload: {
                        ...payload('billing.grace-reminder', 'es', false),
                        paymentMethod: 'MANUAL'
                    }
                })
            })
        ).toThrow();
    });

    it.each([
        ['es', 'Tu acuerdo de Acuerdo Costa termina pronto'],
        ['en', 'Your Acuerdo Costa agreement ends soon'],
        ['pt', 'Seu acordo de Acuerdo Costa termina em breve']
    ] as const)('says the agreement is ending in the %s access-ending subject', (locale, subject) => {
        const result = renderers['billing.access-ending']!({
            row: row({
                template: 'billing.access-ending',
                payload: payload('billing.access-ending', locale, false)
            })
        });
        expect(result.subject).toBe(subject);
    });

    it('collapses whitespace in the trade name of the subject', () => {
        const result = renderers['billing.renewal-upcoming']!({
            row: row({
                template: 'billing.renewal-upcoming',
                payload: {
                    ...payload('billing.renewal-upcoming', 'es', false),
                    agreement: { ...agreement, tradeName: 'Acuerdo\nCosta' }
                }
            })
        });
        expect(result.subject).toBe('Tu acuerdo Acuerdo Costa se renueva pronto');
    });
});
