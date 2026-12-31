import type { AgreedPlanEntry } from '../../../src/lib/billing/agreed-plan-view';

/** Minimal account response with distinctive customer-facing names. */
export function agreementEntry(overrides: Partial<AgreedPlanEntry> = {}): AgreedPlanEntry {
    return {
        agreementId: '11111111-1111-4111-8111-111111111111',
        tradeName: 'Casa del río',
        status: 'OFFERED',
        version: {
            versionId: '22222222-2222-4222-8222-222222222222',
            paymentMethod: 'CARD',
            amountMinor: 123456,
            currency: 'ARS',
            cycle: 'monthly',
            lines: [
                {
                    vertical: 'accommodation',
                    planName: 'Estadía especial',
                    complements: [
                        { slug: 'internal-secret-slug', name: 'Más fotos', quantity: 2 },
                        { slug: 'internal-single', name: 'Portada', quantity: 1 }
                    ]
                }
            ],
            items: ['Sesión de fotos', 'Banner de julio']
        },
        pendingVersion: null,
        payer: null,
        openInstallment: null,
        howToPay: null,
        authorize: { allowed: true },
        responseState: null,
        responseExpiresAt: null,
        interestRecorded: false,
        adjustmentRequests: [],
        existingTitles: [],
        canRespond: false,
        installmentLapsed: false,
        welcome: null,
        ...overrides
    };
}

/** Live payer fixture; all optional API information is explicitly absent. */
export function agreementPayer(status: NonNullable<AgreedPlanEntry['payer']>['status']) {
    return {
        subscriptionId: '33333333-3333-4333-8333-333333333333',
        status,
        nextChargeAt: null,
        graceEndsAt: null,
        serviceEndsAt: null,
        declaredPayerEmailMasked: null,
        checkoutPending: false,
        rejectionCause: null
    };
}

/** Open installment fixture used for both the first payment and regular months. */
export const openInstallment = {
    amountMinor: 123456,
    periodStart: '2026-12-01T03:00:00Z',
    dueAt: '2026-12-11T03:00:00Z',
    lastPayableDay: '2026-12-10',
    first: false
};
