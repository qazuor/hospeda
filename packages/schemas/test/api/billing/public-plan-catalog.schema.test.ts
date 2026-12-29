import { describe, expect, it } from 'vitest';
import { PublicPlanCatalogResponseSchema } from '../../../src/api/billing/public-plan-catalog.schema.js';

const id = '11111111-1111-4111-8111-111111111111';
const plan = {
    planId: id,
    planVersionId: id,
    slug: 'standard',
    name: 'Standard',
    description: null,
    pricingOrder: 1,
    rank: 1,
    trialDays: 14,
    inheritsTouristVip: false,
    entitlements: ['listing.publish'],
    limits: { listings: 2 },
    billingOptions: [
        { id, cycle: 'monthly', amount: 1000, currency: 'ARS' },
        {
            id: '22222222-2222-4222-8222-222222222222',
            cycle: 'annual',
            amount: 10000,
            currency: 'ARS'
        }
    ]
};
const floor = {
    planId: id,
    planVersionId: id,
    slug: 'free',
    name: 'Free',
    description: null,
    pricingOrder: 0,
    rank: 0,
    trialDays: 0,
    entitlements: ['favorites'],
    limits: { listings: 0 }
};

describe('PublicPlanCatalogResponseSchema', () => {
    it('accepts one plan with two billing options', () => {
        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                vertical: 'accommodation',
                plans: [plan],
                floor
            }).success
        ).toBe(true);
    });

    it.each([
        'SINGLE',
        'COMPLEX',
        'HOTEL',
        null,
        undefined
    ])('accepts a plan with the category %s and keeps it (HOS-55)', (family) => {
        const parsed = PublicPlanCatalogResponseSchema.parse({
            vertical: 'accommodation',
            plans: [{ ...plan, family }],
            floor
        });

        expect(parsed.plans[0]?.family).toBe(family);
    });

    it('rejects an unknown category and a floor with one (HOS-55)', () => {
        const base = { vertical: 'accommodation', plans: [], floor: null };

        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                ...base,
                plans: [{ ...plan, family: 'CABIN' }]
            }).success
        ).toBe(false);
        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                ...base,
                floor: { ...floor, family: 'SINGLE' }
            }).success
        ).toBe(false);
    });

    it('accepts empty plans and empty billing options', () => {
        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                vertical: 'tourist',
                plans: [],
                floor: null
            }).success
        ).toBe(true);
        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                vertical: 'tourist',
                plans: [{ ...plan, billingOptions: [] }],
                floor: null
            }).success
        ).toBe(true);
    });

    it('rejects a floor with billing options', () => {
        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                vertical: 'tourist',
                plans: [],
                floor: { ...floor, billingOptions: [] }
            }).success
        ).toBe(false);
    });

    it.each([
        { vertical: 'partner', plans: [], floor: null },
        {
            vertical: 'tourist',
            plans: [{ ...plan, billingOptions: [{ ...plan.billingOptions[0], currency: 'USD' }] }],
            floor: null
        },
        {
            vertical: 'tourist',
            plans: [{ ...plan, billingOptions: [{ ...plan.billingOptions[0], cycle: 'weekly' }] }],
            floor: null
        },
        {
            vertical: 'tourist',
            plans: [{ ...plan, billingOptions: [{ ...plan.billingOptions[0], amount: 1.5 }] }],
            floor: null
        }
    ])('rejects invalid catalog data', (data) => {
        expect(PublicPlanCatalogResponseSchema.safeParse(data).success).toBe(false);
    });
});

describe('PublicPlanCatalogResponseSchema addonLimitIncrements (HOS-3204)', () => {
    const base = { vertical: 'experience', plans: [], floor: null };

    it('accepts a map of limit key to a positive integer amount', () => {
        const parsed = PublicPlanCatalogResponseSchema.safeParse({
            ...base,
            addonLimitIncrements: { max_experience_departures: 5 }
        });

        expect(parsed.success && parsed.data.addonLimitIncrements).toEqual({
            max_experience_departures: 5
        });
    });

    it('stays optional so an older API response still parses', () => {
        expect(PublicPlanCatalogResponseSchema.safeParse(base).success).toBe(true);
    });

    it.each([0, -1, 1.5, '5'])('rejects the amount %s', (amount) => {
        expect(
            PublicPlanCatalogResponseSchema.safeParse({
                ...base,
                addonLimitIncrements: { max_experience_departures: amount }
            }).success
        ).toBe(false);
    });
});
