import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingSignupRenderers } from '../../../src/services/outbox/billing-signup-renderers.js';
import { row } from './outbox-batch.harness.js';

const siteUrl = 'https://hospeda.test';
const renderers = createBillingSignupRenderers({ siteUrl });
const agreement = {
    tradeName: 'Acuerdo Costa',
    lines: [
        {
            vertical: 'accommodation',
            planName: 'Costa Pro',
            touristVipLost: true,
            oneTimeAddons: [
                { name: 'Fotos extra', remainingDays: 5, scope: 'VERTICAL_SUBSCRIPTION' },
                { name: 'Persona extra', remainingDays: 7, scope: 'USER' }
            ]
        },
        { vertical: 'venue', planName: 'Noche Plus', touristVipLost: false }
    ]
};

function payload(template: string, locale: 'es' | 'en' | 'pt', accountUnclaimed = false) {
    const common = { subscriptionId: 'payer-id', locale, agreement, accountUnclaimed };
    if (template === 'billing.arrears-suspension') return { ...common, paymentMethod: 'CARD' };
    if (template === 'billing.chargeback-suspension')
        return {
            ...common,
            paymentMethod: 'CARD',
            chargedBackPayment: {
                amountMinor: 10_000,
                currency: 'ARS',
                chargedOn: '2027-01-10'
            }
        };
    return {
        ...common,
        serviceEndsAt: '2027-01-10T02:00:00.000Z',
        recurringAddonsCut: true
    };
}

describe('HOS-3552 agreement suspension notices', () => {
    for (const template of [
        'billing.arrears-suspension',
        'billing.chargeback-suspension',
        'billing.paid-after-cancellation'
    ]) {
        it.each([
            ['es', 'Alojamiento', 'pierde los beneficios de Turista VIP'],
            ['en', 'Accommodation', 'loses Tourist VIP benefits'],
            ['pt', 'Hospedagem', 'perde os benefícios do Turista VIP']
        ] as const)(`${template} renders agreement lines in %s`, (locale, vertical, vipCopy) => {
            const result = renderers[template]!({
                row: row({ template, payload: payload(template, locale) })
            });
            const html = renderToStaticMarkup(result.react);
            expect(html).toContain('Acuerdo Costa');
            expect(html).toContain(vertical);
            expect(html).toContain('Costa Pro');
            expect(html).toContain('Noche Plus');
            if (template === 'billing.paid-after-cancellation') {
                expect(html).not.toContain(vipCopy);
                expect(html).not.toContain('Fotos extra');
            } else {
                expect(html).toContain(vipCopy);
                expect(html.match(new RegExp(vipCopy, 'g'))).toHaveLength(1);
                expect(html).toContain('Fotos extra');
                expect(html).not.toContain('Persona extra');
            }
        });

        it(`${template} replaces the account button for an unclaimed customer`, () => {
            const html = renderToStaticMarkup(
                renderers[template]!({
                    row: row({ template, payload: payload(template, 'es', true) })
                }).react
            );
            expect(html).toContain(
                'Para administrarlo online, activá tu cuenta con el link que te enviamos.'
            );
            expect(html).not.toContain('/mi-cuenta/');
        });
    }

    const addonCopy = {
        es: {
            intro: 'Lo que compraste por única vez sigue activo:',
            one: 'A «Fotos extra» le queda 1 día.',
            other: 'A «Fotos extra» le quedan 5 días.'
        },
        en: {
            intro: 'Your one-time purchases stay active:',
            one: '«Fotos extra» has 1 day left.',
            other: '«Fotos extra» has 5 days left.'
        },
        pt: {
            intro: 'O que você comprou por uma vez segue ativo:',
            one: '«Fotos extra» tem 1 dia restante.',
            other: '«Fotos extra» tem 5 dias restantes.'
        }
    } as const;

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('lists a one-time add-on with its plural days in %s', (locale) => {
        const html = renderToStaticMarkup(
            renderers['billing.arrears-suspension']!({
                row: row({
                    template: 'billing.arrears-suspension',
                    payload: payload('billing.arrears-suspension', locale)
                })
            }).react
        );
        expect(html).toContain(addonCopy[locale].intro);
        expect(html).toContain(addonCopy[locale].other);
    });

    it.each(['es', 'en', 'pt'] as const)('renders the singular one-time add-on in %s', (locale) => {
        const oneDay = {
            ...agreement,
            lines: [
                {
                    vertical: 'accommodation',
                    planName: 'Costa Pro',
                    touristVipLost: false,
                    oneTimeAddons: [
                        { name: 'Fotos extra', remainingDays: 1, scope: 'VERTICAL_SUBSCRIPTION' }
                    ]
                }
            ]
        };
        const html = renderToStaticMarkup(
            renderers['billing.chargeback-suspension']!({
                row: row({
                    template: 'billing.chargeback-suspension',
                    payload: {
                        ...payload('billing.chargeback-suspension', locale),
                        agreement: oneDay
                    }
                })
            }).react
        );
        expect(html).toContain(addonCopy[locale].intro);
        expect(html).toContain(addonCopy[locale].one);
    });

    it('renders the chargeback date per locale', () => {
        const expected = {
            es: '10 de enero de 2027',
            en: 'January 10, 2027',
            pt: '10 de janeiro de 2027'
        } as const;
        for (const [locale, copy] of Object.entries(expected) as ['es' | 'en' | 'pt', string][]) {
            const html = renderToStaticMarkup(
                renderers['billing.chargeback-suspension']!({
                    row: row({
                        template: 'billing.chargeback-suspension',
                        payload: payload('billing.chargeback-suspension', locale)
                    })
                }).react
            );
            expect(html).toContain(copy);
        }
    });

    it('renders the paid-after-cancellation date per locale', () => {
        const expected = {
            es: '9 de enero de 2027',
            en: 'January 9, 2027',
            pt: '9 de janeiro de 2027'
        } as const;
        for (const [locale, copy] of Object.entries(expected) as ['es' | 'en' | 'pt', string][]) {
            const html = renderToStaticMarkup(
                renderers['billing.paid-after-cancellation']!({
                    row: row({
                        template: 'billing.paid-after-cancellation',
                        payload: payload('billing.paid-after-cancellation', locale)
                    })
                }).react
            );
            expect(html).toContain(copy);
        }
    });
});
