import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createBillingManualPaymentRenderers } from '../../../src/services/outbox/billing-manual-payment-renderers.js';
import { MANUAL_INSTALLMENT_UNPAID_SUBJECT } from '../../../src/templates/billing/manual-installment-unpaid.js';
import { row } from './outbox-batch.harness.js';

const renderer = createBillingManualPaymentRenderers()['billing.manual-installment-unpaid']!;
const payload = {
    manualPaymentId: 'manual-1',
    subscriptionId: 'subscription-1',
    vertical: 'partner',
    periodStart: '2026-09-03T12:00:00.000Z',
    openedAt: '2026-09-04T12:00:00.000Z',
    firstInstallment: false
};

describe('manual installment notice renderer', () => {
    it('renders the subject and period', async () => {
        const mail = await renderer({
            row: row({ template: 'billing.manual-installment-unpaid', payload })
        });
        const html = renderToStaticMarkup(mail.react);
        expect(mail.subject).toBe(MANUAL_INSTALLMENT_UNPAID_SUBJECT);
        expect(html).toContain('septiembre');
        expect(html).toContain('subscription-1');
        // The installment id identifies the row staff must act on (E2E billing-35 filters by it).
        expect(html).toContain('manual-1');
        expect(html).toContain('Renovación');
        expect(html).toContain('Vertical');
        expect(html).not.toContain('class="hospeda-btn"');
        expect(html).toContain('Clientes y cobros → Suscripciones');
    });

    it('links the subscription page in the admin panel and names the holder when it can', async () => {
        const reader = vi.fn(async () => ({
            subscriptions: new Map([
                [
                    'subscription-1',
                    {
                        holderName: 'Ana Pérez',
                        holderEmail: null,
                        vertical: 'partner',
                        planName: 'Oro',
                        cycle: null,
                        amountMinor: null,
                        currency: null,
                        status: 'ACTIVE',
                        listingNames: []
                    }
                ]
            ]),
            addonInstances: new Map(),
            openMarks: new Map()
        }));
        const withAdmin = createBillingManualPaymentRenderers({
            adminUrl: 'https://admin.hospeda.test/',
            readSubjects: reader
        })['billing.manual-installment-unpaid']!;
        const mail = await withAdmin({
            row: row({ template: 'billing.manual-installment-unpaid', payload })
        });
        const html = renderToStaticMarkup(mail.react);
        expect(html).toContain(
            'href="https://admin.hospeda.test/clientes/suscripciones/subscription-1"'
        );
        expect(html).toContain('Ana Pérez');
        expect(reader).toHaveBeenCalledTimes(1);
    });

    it('HOS-2580 names the Partner and links it in the admin panel', async () => {
        // Arrange
        const reader = async () => ({
            subscriptions: new Map([
                [
                    'subscription-1',
                    {
                        holderName: 'Ana Pérez',
                        holderEmail: null,
                        vertical: 'partner',
                        planName: 'Plata',
                        cycle: null,
                        amountMinor: null,
                        currency: null,
                        status: 'ACTIVE',
                        listingNames: [],
                        partner: { id: 'partner-1', name: 'Bodega del Río' }
                    }
                ]
            ]),
            addonInstances: new Map(),
            openMarks: new Map()
        });
        const render = (adminUrl?: string) =>
            createBillingManualPaymentRenderers({
                readSubjects: reader,
                ...(adminUrl ? { adminUrl } : {})
            })['billing.manual-installment-unpaid']!({
                row: row({ template: 'billing.manual-installment-unpaid', payload })
            });

        // Act
        const linked = renderToStaticMarkup((await render('https://admin.hospeda.test')).react);
        const unlinked = renderToStaticMarkup((await render()).react);

        // Assert
        expect(linked).toContain('Aliado');
        expect(linked).toContain('Bodega del Río');
        expect(linked).toContain('href="https://admin.hospeda.test/clientes/aliados/partner-1"');
        // The installment id stays: E2E billing-35 filters the mail by it.
        expect(linked).toContain('manual-1');
        expect(unlinked).toContain('Bodega del Río');
        expect(unlinked).not.toContain('/clientes/aliados/partner-1');
    });

    it('renders without the holder, and reports it, when the reader throws', async () => {
        const onEnrichmentError = vi.fn();
        const failing = createBillingManualPaymentRenderers({
            adminUrl: 'https://admin.hospeda.test',
            readSubjects: async () => {
                throw new Error('db down');
            },
            onEnrichmentError
        })['billing.manual-installment-unpaid']!;
        const mail = await failing({
            row: row({ template: 'billing.manual-installment-unpaid', payload })
        });
        const html = renderToStaticMarkup(mail.react);
        expect(html).not.toContain('Titular');
        expect(html).not.toContain('Aliado');
        expect(html).toContain('/clientes/suscripciones/subscription-1');
        expect(onEnrichmentError).toHaveBeenCalledTimes(1);
    });

    it('throws TypeError for an invalid payload', () => {
        expect(() =>
            renderer({
                row: row({
                    template: 'billing.manual-installment-unpaid',
                    payload: { ...payload, periodStart: 'tomorrow' }
                })
            })
        ).toThrow(TypeError);
    });

    it('throws TypeError for an extra payload property', () => {
        expect(() =>
            renderer({
                row: row({
                    template: 'billing.manual-installment-unpaid',
                    payload: { ...payload, unexpected: true }
                })
            })
        ).toThrow(TypeError);
    });
});

describe('HOS-3399 staff notice of an agreement installment', () => {
    const agreementPayload = {
        manualPaymentId: 'manual-2',
        subscriptionId: 'subscription-2',
        agreement: {
            tradeName: 'Acuerdo Costa',
            lines: [
                { vertical: 'accommodation', planName: 'Costa Pro' },
                { vertical: 'venue', planName: 'Noche Plus' }
            ],
            items: []
        },
        lastPayableDay: '2027-01-10',
        howToPay: null,
        periodStart: '2027-01-01T03:00:00.000Z',
        openedAt: '2027-01-01T03:00:00.000Z',
        firstInstallment: false
    };

    it('names the trade name, every line and the last day to pay', async () => {
        const mail = await renderer({
            row: row({
                template: 'billing.manual-installment-unpaid',
                payload: agreementPayload
            })
        });
        const html = renderToStaticMarkup(mail.react);

        expect(html).toContain('Acuerdo Costa');
        expect(html).toContain('Alojamiento: Costa Pro; Comer y salir: Noche Plus');
        expect(html).toContain('10 de enero de 2027');
        expect(html).not.toContain('Vertical');
    });

    it('rejects an agreement payload that also names a vertical', () => {
        expect(() =>
            renderer({
                row: row({
                    template: 'billing.manual-installment-unpaid',
                    payload: { ...agreementPayload, vertical: 'venue' }
                })
            })
        ).toThrow('Invalid manual installment notice payload');
    });
});
