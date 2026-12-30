import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingGraceReminderRenderers } from '../../../src/services/outbox/billing-grace-reminder-renderers.js';
import { GRACE_REMINDER_SUBJECT } from '../../../src/templates/billing/grace-reminder.js';
import { mailBodyOf } from '../../templates/helpers/mail-body.js';
import { row } from './outbox-batch.harness.js';

const renderers = createBillingGraceReminderRenderers({ siteUrl: 'https://hospeda.test' });
const base = {
    subscriptionId: 'private-id',
    vertical: 'venue',
    graceEndsAt: '2026-10-20T02:00:00.000Z',
    daysBefore: 3,
    deadlinesVersion: 1,
    paymentMethod: 'CARD'
};

describe('TEST:1707:5 AC:1707:5 grace reminder renderer', () => {
    it('renders the manual agreement deadline as the 10th without failed-card language', () => {
        const result = renderers['billing.grace-reminder']!({
            row: row({
                template: 'billing.grace-reminder',
                payload: {
                    ...base,
                    paymentMethod: 'MANUAL',
                    locale: 'es',
                    graceEndsAt: '2027-02-11T03:00:00Z',
                    lastPayableDay: '2027-02-10',
                    accountUnclaimed: false,
                    agreement: {
                        tradeName: 'Costa',
                        lines: [{ vertical: 'venue', planName: 'Local' }]
                    }
                }
            })
        });
        const body = mailBodyOf({ html: renderToStaticMarkup(result.react) });
        expect(body).toContain('Te queda hasta el 10 de febrero de 2027');
        expect(body).not.toContain('11 de febrero');
        expect(body).not.toMatch(/tarjeta|Mercado Pago|cobro fallido/i);
    });
    it('renders configured subject, local end date, Mercado Pago retry, and subscription link without identifiers', () => {
        const result = renderers['billing.grace-reminder']!({
            row: row({ template: 'billing.grace-reminder', payload: base })
        });
        const html = renderToStaticMarkup(result.react);
        expect(result.subject).toBe(GRACE_REMINDER_SUBJECT);
        expect(html).toContain('Comer y salir');
        expect(html).toContain('19 de octubre de 2026');
        expect(html).toContain('Faltan 3 días');
        expect(html).toContain('Mercado Pago');
        expect(html).toContain('https://hospeda.test/es/mi-cuenta/suscripcion/');
        expect(html).not.toContain('private-id');
        const manual = renderers['billing.grace-reminder']!({
            row: row({
                template: 'billing.grace-reminder',
                payload: { ...base, paymentMethod: 'MANUAL' }
            })
        });
        const manualHtml = renderToStaticMarkup(manual.react);
        // The template's copy only: the user footer's security card says "tarjeta".
        expect(mailBodyOf({ html: manualHtml })).not.toMatch(
            /tarjeta|débito|cobro automático|Mercado Pago/i
        );
        expect(manualHtml).toContain('transferencia');
    });
    it('uses singular wording and rejects incomplete payloads', () => {
        const result = renderers['billing.grace-reminder']!({
            row: row({ template: 'billing.grace-reminder', payload: { ...base, daysBefore: 1 } })
        });
        const singularHtml = renderToStaticMarkup(result.react);
        expect(singularHtml).toContain('Falta 1 día');
        expect(singularHtml).not.toContain('Faltan 1 día');
        expect(() =>
            renderers['billing.grace-reminder']!({
                row: row({ template: 'billing.grace-reminder', payload: {} })
            })
        ).toThrow(TypeError);
    });

    it('renders legacy payloads without paymentMethod with the card copy', () => {
        const { paymentMethod: _ignored, ...legacyPayload } = base;
        const result = renderers['billing.grace-reminder']!({
            row: row({ template: 'billing.grace-reminder', payload: legacyPayload })
        });
        const html = renderToStaticMarkup(result.react);
        expect(html).toContain('Mercado Pago');
        expect(html).not.toContain('transferencia');
    });

    it.each([['CASH'], [null]])('rejects a present payment method %s', (paymentMethod) => {
        expect(() =>
            renderers['billing.grace-reminder']!({
                row: row({
                    template: 'billing.grace-reminder',
                    payload: { ...base, paymentMethod }
                })
            })
        ).toThrow(TypeError);
    });
});
