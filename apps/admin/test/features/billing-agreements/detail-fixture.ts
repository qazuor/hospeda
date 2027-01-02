import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';

/** Valid detail fixture with a Partner line and no historical payer invented by the UI. */
export function agreementDetail(): AdminAgreementDetailResponse {
    return {
        agreementId: '11111111-1111-4111-8111-111111111111',
        tradeName: 'Example agreement',
        customer: {
            userId: '22222222-2222-4222-8222-222222222222',
            email: 'client@example.test',
            displayName: 'Client',
            claimed: false,
            hasPartnerProfile: false,
            accountLocale: 'pt'
        },
        status: 'OFFERED',
        endReason: null,
        endedAt: null,
        internalNotes: 'Staff notes',
        versions: [
            {
                versionId: '33333333-3333-4333-8333-333333333333',
                versionNumber: 1,
                changeKind: 'INITIAL',
                status: 'OFFERED',
                paymentMethod: 'CARD',
                amountMinor: 10000,
                currency: 'ARS',
                cycle: 'monthly',
                graceDays: 3,
                lines: [
                    {
                        vertical: VerticalEnum.PARTNER,
                        planId: '44444444-4444-4444-8444-444444444444',
                        planVersionId: '55555555-5555-4555-8555-555555555555',
                        planName: 'Custom Partner',
                        complements: [
                            {
                                addonVersionId: '66666666-6666-4666-8666-666666666666',
                                slug: 'extra',
                                name: 'Extra photos',
                                quantity: 2
                            }
                        ]
                    }
                ],
                items: ['Photo session'],
                activatedAt: null,
                closedAt: null,
                createdAt: '2027-01-01T12:00:00.000Z'
            }
        ],
        payer: null,
        children: [],
        openMarks: [],
        openInstallment: null,
        responseHistory: {
            states: [],
            adjustments: [],
            warnings: [],
            problems: [],
            hasMore: false
        },
        link: { state: 'NONE', locale: null, expiresAt: null, consumedAt: null, revokeReason: null }
    };
}
