import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingRenewalRenderers } from '../../../src/services/outbox/billing-renewal-renderers.js';
import { RENEWAL_UPCOMING_SUBJECT } from '../../../src/templates/billing/renewal-upcoming.js';
import { mailBodyOf } from '../../templates/helpers/mail-body.js';
import { row } from './outbox-batch.harness.js';

const renderers = createBillingRenewalRenderers({ siteUrl: 'https://hospeda.test' });
const subscriptionId = 'private-subscription-id';

describe('HOS-1622 TEST:B13a:13 AC:B13a:13 the renewal notice renders', () => {
    it('renders the exact subject, customer date and approved copy without identifiers', async () => {
        const result = await renderers['billing.renewal-upcoming']!({
            row: row({
                template: 'billing.renewal-upcoming',
                payload: {
                    subscriptionId,
                    vertical: 'accommodation',
                    planName: 'Plan premium',
                    renewalDate: '2026-10-20',
                    daysBefore: 5,
                    paymentMethod: 'CARD',
                    deadlinesVersion: 1
                }
            })
        });
        const html = renderToStaticMarkup(result.react);
        expect(result.subject).toBe(RENEWAL_UPCOMING_SUBJECT);
        expect(html).toContain('Plan premium');
        expect(html).toContain('20 de octubre de 2026');
        expect(html).toContain('Mercado Pago');
        expect(html).toContain('darte de baja');
        expect(html).not.toContain(subscriptionId);
        const manual = renderers['billing.renewal-upcoming']!({
            row: row({
                template: 'billing.renewal-upcoming',
                payload: {
                    subscriptionId,
                    planName: 'Plan premium',
                    renewalDate: '2026-10-20',
                    daysBefore: 5,
                    paymentMethod: 'MANUAL'
                }
            })
        });
        const manualHtml = renderToStaticMarkup(manual.react);
        expect(manualHtml).toContain('transferencia');
        expect(mailBodyOf({ html: manualHtml })).not.toMatch(
            /tarjeta|débito|cobro automático|Mercado Pago/i
        );
    });

    it('uses singular preview text one day before renewal', async () => {
        const result = await renderers['billing.renewal-upcoming']!({
            row: row({
                template: 'billing.renewal-upcoming',
                payload: {
                    subscriptionId,
                    planName: 'Plan premium',
                    renewalDate: '2026-10-20',
                    daysBefore: 1,
                    paymentMethod: 'CARD'
                }
            })
        });
        expect(renderToStaticMarkup(result.react)).toContain(
            'Falta 1 día para la renovación de tu plan'
        );
    });

    it('renders legacy payloads without paymentMethod with the card copy', () => {
        const result = renderers['billing.renewal-upcoming']!({
            row: row({
                template: 'billing.renewal-upcoming',
                payload: {
                    subscriptionId,
                    planName: 'Plan premium',
                    renewalDate: '2026-10-20',
                    daysBefore: 5
                }
            })
        });
        const html = renderToStaticMarkup(result.react);
        expect(html).toContain('Mercado Pago');
        expect(html).not.toContain('transferencia');
    });

    it.each([
        ['empty payload', {}],
        [
            'malformed date',
            { subscriptionId, planName: 'Plan', renewalDate: '20-10-2026', daysBefore: 5 }
        ],
        [
            'zero days',
            { subscriptionId, planName: 'Plan', renewalDate: '2026-10-20', daysBefore: 0 }
        ],
        ['empty plan', { subscriptionId, planName: '', renewalDate: '2026-10-20', daysBefore: 5 }],
        [
            'unknown payment method',
            {
                subscriptionId,
                planName: 'Plan',
                renewalDate: '2026-10-20',
                daysBefore: 5,
                paymentMethod: 'CASH'
            }
        ],
        [
            'null payment method',
            {
                subscriptionId,
                planName: 'Plan',
                renewalDate: '2026-10-20',
                daysBefore: 5,
                paymentMethod: null
            }
        ]
    ])('rejects %s', (_label, payload) => {
        expect(() =>
            renderers['billing.renewal-upcoming']!({
                row: row({ template: 'billing.renewal-upcoming', payload })
            })
        ).toThrow(TypeError);
    });
});

describe('HOS-3415 AC-16.2 the renewal notice of a MANUAL agreement', () => {
    const agreementRow = (extra: Record<string, unknown>) =>
        row({
            template: 'billing.renewal-upcoming',
            payload: {
                subscriptionId,
                agreement: {
                    tradeName: 'Acuerdo Costa',
                    lines: [{ vertical: 'venue', planName: 'Plan privado', complements: [] }],
                    items: []
                },
                accountUnclaimed: false,
                locale: 'es',
                renewalDate: '2027-01-01',
                daysBefore: 5,
                paymentMethod: 'MANUAL',
                lastPayableDay: '2027-01-10',
                ...extra
            }
        });
    const htmlOf = (extra: Record<string, unknown>) =>
        renderToStaticMarkup(
            renderers['billing.renewal-upcoming']!({ row: agreementRow(extra) }).react
        );

    it.each([
        ['es', 'se abre el 1', '10 de enero de 2027', 'te envía por correo'],
        ['en', 'opens on the 1st', 'January 10, 2027', 'will email you'],
        ['pt', 'abre no dia 1', '10 de janeiro de 2027', 'vai te enviar por e-mail']
    ])('says when it opens, until when and how to pay in %s', (locale, opens, until, fallback) => {
        const written = htmlOf({ locale, howToPay: 'Alias: costa.sur\nTitular: Hospeda' });
        expect(written).toContain(opens);
        expect(written).toContain(until);
        expect(written).toContain('Alias: costa.sur<br/>Titular: Hospeda');
        // The text the customer reads: the styles name `hd-card`, so only what follows them counts.
        const afterStyles = mailBodyOf({ html: written }).split('</style>').at(-1) ?? '';
        const text = [...afterStyles.matchAll(/>([^<]+)</g)].map(([, words]) => words).join(' ');
        expect(text).toContain(opens);
        expect(text).toContain('Alias: costa.sur');
        expect(text).not.toMatch(/tarjeta|débito|\bcard\b|cartão|Mercado Pago/i);
        // Nothing written by staff: absent or null both show the default.
        expect(htmlOf({ locale })).toContain(fallback);
        expect(htmlOf({ locale, howToPay: null })).toContain(fallback);
    });

    it('offers no way into My account to an unclaimed customer', () => {
        expect(htmlOf({})).toContain('/mi-cuenta/');
        expect(htmlOf({ accountUnclaimed: true })).not.toContain('/mi-cuenta/');
    });
});
