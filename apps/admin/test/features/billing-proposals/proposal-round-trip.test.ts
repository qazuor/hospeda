import {
    CommercialProposalDraftUpdateInputSchema,
    type CommercialProposalOptions,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    proposalFormFromDetail,
    toDraftUpdateInput
} from '@/features/billing-proposals/lib/proposal-form-mapping';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ADDON = '22222222-2222-4222-8222-222222222222';

const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: PLAN,
                    planVersionId: PLAN,
                    name: 'Gold',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'leads', quota: 10 }],
                    limits: [{ key: 'locations', value: 2 }]
                }
            ],
            entitlements: [{ key: 'leads', label: 'Leads', metered: true }],
            limits: [{ key: 'locations', label: 'Locations' }],
            complements: []
        }
    ],
    cardAmountBounds: { floorMinor: 1, ceilingMinor: 10_000_000 }
};

const line = {
    vertical: VerticalEnum.PARTNER,
    planVersionId: PLAN,
    entitlements: [
        { key: 'leads', quota: null },
        { key: 'exports', quota: 0 }
    ],
    limits: [
        { key: 'locations', value: 0 },
        { key: 'photos', value: UNLIMITED_LIMIT_VALUE }
    ],
    complements: [{ addonVersionId: ADDON, quantity: 7 }]
};

describe('saved proposal round trip', () => {
    // Whole pesos only: a total with cents is refused, never resubmitted (proposal-amount).
    it.each([
        100, 500, 100_000, 100_000_500, 999_999_900
    ])('resubmits the same numbers untouched for an amount of %i minor units', (amountMinor) => {
        // Arrange
        const version = {
            versionNumber: 1,
            recipientName: 'Client',
            recipientEmail: 'client@example.com',
            recipientCompany: null,
            locale: 'es',
            content: { lines: [{ ...line, adjusted: true }], items: [] },
            amountMinor,
            cycle: 'annual',
            paymentMethod: 'CARD',
            validityDays: 365,
            conditionsText: 'Saved'
        };
        const form = proposalFormFromDetail({
            detail: { versions: [version], linkedUserId: null } as never,
            options
        });

        // Act
        const body = toDraftUpdateInput({
            form,
            expectedUpdatedAt: '2026-12-01T00:00:00.000Z'
        });

        // Assert
        expect(CommercialProposalDraftUpdateInputSchema.safeParse(body).success).toBe(true);
        expect(body.lines).toEqual([line]);
        expect(body.validityDays).toBe(365);
        expect(body.amountMinor).toBe(amountMinor);
    });
});
