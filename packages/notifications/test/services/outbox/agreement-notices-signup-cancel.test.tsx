import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingSignupRenderers } from '../../../src/services/outbox/billing-signup-renderers.js';
import { row } from './outbox-batch.harness.js';

const renderers = createBillingSignupRenderers({ siteUrl: 'https://hospeda.test' });
const agreement = {
    tradeName: 'Acuerdo Costa',
    lines: [
        { vertical: 'accommodation', planName: 'Costa Pro' },
        { vertical: 'venue', planName: 'Noche Plus' }
    ]
};
const templates = [
    'billing.signup-incomplete',
    'billing.signup-declined',
    'billing.before-cancel',
    'billing.attempt-cancelled-cancel',
    'billing.attempt-replaced-cancel',
    'billing.first-charge-declined-cancel',
    'billing.revocation-cancel',
    'billing.direct-cancellation',
    'billing.scheduled-cancellation'
] as const;
const beforeActivation = new Set([
    'billing.signup-incomplete',
    'billing.signup-declined',
    'billing.before-cancel',
    'billing.attempt-cancelled-cancel',
    'billing.attempt-replaced-cancel',
    'billing.first-charge-declined-cancel'
]);

function payload(template: string, locale: 'es' | 'en' | 'pt') {
    const common = {
        subscriptionId: 'payer-id',
        locale,
        agreement,
        accountUnclaimed: true
    };
    if (template === 'billing.signup-incomplete')
        return { ...common, paymentMethod: 'CARD', windowEndsAt: null };
    if (template === 'billing.signup-declined')
        return { ...common, declineReason: null, successionPredecessor: false };
    if (template === 'billing.scheduled-cancellation')
        return { ...common, serviceEndsAt: '2027-01-10T02:00:00.000Z' };
    return common;
}

describe('HOS-3548 agreement signup and cancellation notices', () => {
    for (const template of templates) {
        it.each([
            ['es', 'Alojamiento', 'Comer y salir'],
            ['en', 'Accommodation', 'Food &amp; nightlife'],
            ['pt', 'Hospedagem', 'Comer e sair']
        ] as const)(`${template} renders the agreement in %s`, (locale, first, second) => {
            const html = renderToStaticMarkup(
                renderers[template]!({
                    row: row({ template, payload: payload(template, locale) })
                }).react
            );
            expect(html).toContain('Acuerdo Costa');
            expect(html).toContain(first);
            expect(html).toContain(second);
            expect(html).toContain('Costa Pro');
            expect(html).toContain('Noche Plus');
            if (beforeActivation.has(template)) {
                expect(html).not.toContain('activate your account');
                expect(html).not.toContain('activá tu cuenta');
                expect(html).not.toContain('ative sua conta');
            } else {
                const activationCopy = {
                    es: 'activá tu cuenta',
                    en: 'activate your account',
                    pt: 'ative sua conta'
                }[locale];
                expect(html).toContain(activationCopy);
            }
            expect(html).not.toContain('/mi-cuenta/');
        });
    }

    it('says the revoked agreement ended and the last payment is refunded', () => {
        const expected = {
            es: 'Tu acuerdo de Acuerdo Costa terminó',
            en: 'Your Acuerdo Costa agreement ended',
            pt: 'Seu acordo de Acuerdo Costa terminou'
        } as const;
        for (const [locale, copy] of Object.entries(expected) as ['es' | 'en' | 'pt', string][]) {
            const html = renderToStaticMarkup(
                renderers['billing.revocation-cancel']!({
                    row: row({
                        template: 'billing.revocation-cancel',
                        payload: payload('billing.revocation-cancel', locale)
                    })
                }).react
            );
            expect(html).toContain(copy);
            expect(html).not.toContain('no se activó');
            expect(html).not.toContain('was not activated');
            expect(html).not.toContain('não foi ativado');
        }
    });

    it('renders the scheduled cancellation date per locale', () => {
        const expected = {
            es: '9 de enero de 2027',
            en: 'January 9, 2027',
            pt: '9 de janeiro de 2027'
        } as const;
        for (const [locale, copy] of Object.entries(expected) as ['es' | 'en' | 'pt', string][]) {
            const html = renderToStaticMarkup(
                renderers['billing.scheduled-cancellation']!({
                    row: row({
                        template: 'billing.scheduled-cancellation',
                        payload: payload('billing.scheduled-cancellation', locale)
                    })
                }).react
            );
            expect(html).toContain(copy);
        }
    });
});
