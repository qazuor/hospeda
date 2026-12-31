import { describe, expect, it } from 'vitest';
import {
    BILLING_CYCLE_MONTHS,
    BILLING_CYCLES,
    CreatePlanRequestSchema,
    PlanPublicationChangeSchema,
    PlanPublicationConfirmationSchema,
    PlanVersionEntitlementInputSchema,
    PreviewPlanVersionRequestSchema,
    PublishedPlanVersionSchema,
    PublishPlanVersionRequestSchema
} from '../../src/catalog/plan-publication.schema.js';

it('maps every closed billing cycle to its calendar months', () => {
    expect(BILLING_CYCLE_MONTHS).toEqual({
        monthly: 1,
        quarterly: 3,
        semiannual: 6,
        annual: 12
    });
    expect(Object.keys(BILLING_CYCLE_MONTHS)).toEqual([...BILLING_CYCLES]);
});

const content = {
    rank: 20,
    sellable: true,
    trialDays: 7,
    graceDays: 5,
    allowsPause: true,
    inheritsTouristVip: false
};

describe('HOS-1436 V2.3 — action 18 request contracts (AC:V2:6)', () => {
    it('defaults entitlements and limits to empty lists', () => {
        const parsed = PreviewPlanVersionRequestSchema.parse(content);
        expect(parsed.entitlements).toEqual([]);
        expect(parsed.limits).toEqual([]);
        expect(parsed.cycles).toBeUndefined();
    });

    it('requires the explicit confirmation to publish, and none to preview', () => {
        expect(PublishPlanVersionRequestSchema.safeParse(content).success).toBe(false);
        expect(
            PublishPlanVersionRequestSchema.safeParse({ ...content, confirmed: false }).success
        ).toBe(false);
        expect(
            PublishPlanVersionRequestSchema.safeParse({ ...content, confirmed: true }).success
        ).toBe(true);
    });

    describe('HOS-3492 — the private plans based on the plan (AC-17.3)', () => {
        const publish = (extra: Record<string, unknown>) =>
            PublishPlanVersionRequestSchema.safeParse({ ...content, confirmed: true, ...extra });

        it('includes them unless told otherwise', () => {
            expect(publish({}).data?.includePrivatePlans).toBe(true);
        });

        it('needs a reason to leave them out', () => {
            const refused = publish({ includePrivatePlans: false });

            expect(refused.success).toBe(false);
            expect(refused.error?.issues).toEqual([
                expect.objectContaining({
                    path: ['excludePrivatePlansReason'],
                    message: 'zodError.billing.planPublication.excludePrivatePlansReason.required'
                })
            ]);
        });

        it.each([
            [9, false],
            [10, true],
            [300, true],
            [301, false]
        ])('a reason of %i characters is valid: %s', (length, valid) => {
            const excludePrivatePlansReason = ` ${'x'.repeat(length)} `;

            const result = publish({ includePrivatePlans: false, excludePrivatePlansReason });

            expect(result.success).toBe(valid);
        });

        it('keeps both fields out of the content of a version', () => {
            const parsed = PreviewPlanVersionRequestSchema.parse({
                ...content,
                includePrivatePlans: false,
                excludePrivatePlansReason: 'x'.repeat(20)
            });

            expect(parsed).not.toHaveProperty('includePrivatePlans');
            expect(parsed).not.toHaveProperty('excludePrivatePlansReason');
        });
    });

    it('accepts only the closed billing cycles, as an optional subset', () => {
        expect([...BILLING_CYCLES]).toEqual(['monthly', 'quarterly', 'semiannual', 'annual']);
        expect(PreviewPlanVersionRequestSchema.safeParse({ ...content, cycles: [] }).success).toBe(
            true
        );
        expect(
            PreviewPlanVersionRequestSchema.safeParse({ ...content, cycles: ['monthly', 'annual'] })
                .success
        ).toBe(true);
        expect(
            PreviewPlanVersionRequestSchema.safeParse({ ...content, cycles: ['weekly'] }).success
        ).toBe(false);
    });

    it('a metered entitlement carries nullable quotas', () => {
        expect(
            PlanVersionEntitlementInputSchema.safeParse({
                key: 'ai_chat',
                planQuota: 100,
                trialQuota: 10
            }).success
        ).toBe(true);
        expect(
            PlanVersionEntitlementInputSchema.safeParse({ key: 'respond_reviews' }).success
        ).toBe(true);
        expect(
            PlanVersionEntitlementInputSchema.safeParse({ key: 'ai_chat', planQuota: -1 }).success
        ).toBe(false);
    });

    it('create-plan accepts an optional role and rejects an unknown one', () => {
        expect(
            CreatePlanRequestSchema.safeParse({
                vertical: 'accommodation',
                slug: 'floor',
                name: 'Floor',
                role: 'floor'
            }).success
        ).toBe(true);
        expect(
            CreatePlanRequestSchema.safeParse({
                vertical: 'accommodation',
                slug: 'basic',
                name: 'Basic'
            }).success
        ).toBe(true);
        expect(
            CreatePlanRequestSchema.safeParse({
                vertical: 'accommodation',
                slug: 'x',
                name: 'X',
                role: 'premium'
            }).success
        ).toBe(false);
    });
});

describe('HOS-1436 V2.3 — confirmation and published result shapes', () => {
    it('the confirmation names the plan, the current version, the anchored customers and the changes', () => {
        const confirmation = {
            planId: '11111111-1111-4111-8111-111111111111',
            vertical: 'accommodation',
            role: null,
            sellable: true,
            currentVersionId: '22222222-2222-4222-8222-222222222222',
            anchoredCustomers: 0,
            changes: [{ key: 'max_photos_per_accommodation', kind: 'limit', from: 20, to: 30 }],
            privatePlans: {
                affectedPlans: [{ planId: '33333333-3333-4333-8333-333333333333', name: 'P' }],
                additions: [
                    { kind: 'FEATURE', key: 'respond_reviews', value: null },
                    { kind: 'LIMIT', key: 'max_photos_per_accommodation', value: 30 }
                ],
                agreementsToNotify: 1
            },
            message: 'Publicar no mueve a los clientes anclados.'
        };
        expect(PlanPublicationConfirmationSchema.safeParse(confirmation).success).toBe(true);
        const { privatePlans: _omitted, ...withoutReach } = confirmation;
        expect(PlanPublicationConfirmationSchema.safeParse(withoutReach).success).toBe(false);
    });

    it('the published version is a plan_version snapshot', () => {
        expect(
            PublishedPlanVersionSchema.safeParse({
                id: '22222222-2222-4222-8222-222222222222',
                planId: '11111111-1111-4111-8111-111111111111',
                vertical: 'accommodation',
                rank: 20,
                sellable: true,
                current: true,
                trialDays: 7,
                graceDays: 5,
                allowsPause: true,
                inheritsTouristVip: false,
                createdAt: new Date().toISOString()
            }).success
        ).toBe(true);
    });
});

// HOS-1774: zod 4.6 requires unwrapped `z.unknown()` keys; 4.3.6 accepted omission.
it('accepts a publication change whose from/to keys are omitted (zod 4.3.6 parity)', () => {
    const result = PlanPublicationChangeSchema.safeParse({ key: 'rank', kind: 'setting' });
    expect(result.success).toBe(true);
});

describe('HOS-4516 the prices of a version being published', () => {
    const parse = (prices: unknown) =>
        PreviewPlanVersionRequestSchema.safeParse({ ...content, prices }).success;

    it('accepts one positive integer price per cycle, or none', () => {
        expect(parse(undefined)).toBe(true);
        expect(
            parse([
                { cycle: 'monthly', amount: 3_500_000 },
                { cycle: 'annual', amount: 35_000_000 }
            ])
        ).toBe(true);
    });

    it.each([
        [[{ cycle: 'monthly', amount: 0 }]],
        [[{ cycle: 'monthly', amount: 10.5 }]],
        [[{ cycle: 'weekly', amount: 1000 }]],
        [
            [
                { cycle: 'monthly', amount: 1000 },
                { cycle: 'monthly', amount: 2000 }
            ]
        ]
    ])('rejects %j', (prices) => {
        expect(parse(prices)).toBe(false);
    });
});
