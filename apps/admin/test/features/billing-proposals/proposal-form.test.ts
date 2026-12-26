import {
    CommercialProposalCreateInputSchema,
    type CommercialProposalOptions,
    VerticalEnum
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    addComplement,
    addItem,
    addLine,
    changeBasePlan,
    createEmptyProposalForm,
    getAvailableVerticals,
    getProposalFormBlockers,
    getProposalFormWarnings,
    isProposalLineAdjusted,
    moveItem,
    removeLine,
    restoreLine,
    setComplementQuantity,
    setLimit,
    setQuota,
    toggleEntitlement
} from '@/features/billing-proposals/lib/proposal-form';
import { toDraftInput } from '@/features/billing-proposals/lib/proposal-form-mapping';

const PARTNER_PLAN_ID = '11111111-1111-4111-8111-111111111111';
const PARTNER_GOLD_ID = '22222222-2222-4222-8222-222222222222';
const PARTNER_SILVER_ID = '33333333-3333-4333-8333-333333333333';
const TOURIST_PLAN_ID = '44444444-4444-4444-8444-444444444444';
const ADDON_ID = '55555555-5555-4555-8555-555555555555';
const ADDON_VERSION_ID = '66666666-6666-4666-8666-666666666666';

const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: PARTNER_PLAN_ID,
                    planVersionId: PARTNER_GOLD_ID,
                    name: 'Gold',
                    inheritsTouristVip: true,
                    entitlements: [{ key: 'partner_leads', quota: 10 }],
                    limits: [{ key: 'partner_locations', value: 2 }]
                },
                {
                    planId: PARTNER_PLAN_ID,
                    planVersionId: PARTNER_SILVER_ID,
                    name: 'Silver',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'partner_profile', quota: null }],
                    limits: [{ key: 'partner_locations', value: 1 }]
                }
            ],
            entitlements: [
                { key: 'partner_leads', label: 'Leads', metered: true },
                { key: 'partner_profile', label: 'Profile', metered: false }
            ],
            limits: [{ key: 'partner_locations', label: 'Locations' }],
            complements: [
                {
                    addonId: ADDON_ID,
                    addonVersionId: ADDON_VERSION_ID,
                    slug: 'extra-location',
                    name: 'Extra location',
                    scope: 'LISTING',
                    allowsQuantity: true
                }
            ]
        },
        {
            vertical: VerticalEnum.TOURIST,
            plans: [
                {
                    planId: TOURIST_PLAN_ID,
                    planVersionId: TOURIST_PLAN_ID,
                    name: 'Tourist',
                    inheritsTouristVip: false,
                    entitlements: [],
                    limits: []
                }
            ],
            entitlements: [],
            limits: [],
            complements: []
        }
    ],
    cardAmountBounds: { floorMinor: 100_00, ceilingMinor: 1_000_000_00 }
};

const createForm = () =>
    createEmptyProposalForm({
        options,
        defaults: { validityDays: 30, conditionsText: 'Current conditions' }
    });

describe('proposal form (HOS-3301)', () => {
    it('suggests Partner without choosing a plan only for a new proposal', () => {
        const form = createForm();

        expect(form.validityDays).toBe(30);
        expect(form.lines).toMatchObject([
            { vertical: VerticalEnum.PARTNER, planVersionId: null, suggested: true }
        ]);
        expect(getProposalFormBlockers({ form })).toEqual(['lines.0.planVersionId']);
        expect(() => toDraftInput({ form })).toThrow('lines.0.planVersionId');

        const removed = removeLine({ form, index: 0 });
        expect(removed.lines).toEqual([]);
        expect(removed.lines).toHaveLength(0);
    });

    it('does not suggest Partner when it has no sellable plan', () => {
        const noPartnerPlans = {
            ...options,
            verticals: options.verticals.map((entry) =>
                entry.vertical === VerticalEnum.PARTNER ? { ...entry, plans: [] } : entry
            )
        };
        expect(
            createEmptyProposalForm({
                options: noPartnerPlans,
                defaults: { validityDays: 15, conditionsText: '' }
            }).lines
        ).toEqual([]);
    });

    it('offers only missing verticals and refuses duplicates', () => {
        const form = createForm();
        expect(getAvailableVerticals({ form, options }).map(({ vertical }) => vertical)).toEqual([
            VerticalEnum.TOURIST
        ]);

        const withTourist = addLine({ form, vertical: VerticalEnum.TOURIST, options });
        expect(withTourist.lines.map(({ vertical }) => vertical)).toEqual([
            VerticalEnum.PARTNER,
            VerticalEnum.TOURIST
        ]);
        expect(addLine({ form: withTourist, vertical: VerticalEnum.PARTNER, options })).toBe(
            withTourist
        );
    });

    it('loads a plan, tracks adjustments by value and restores every base value', () => {
        let form = changeBasePlan({
            form: createForm(),
            index: 0,
            planVersionId: PARTNER_GOLD_ID,
            options
        });
        expect(form.lines[0]).toMatchObject({
            suggested: false,
            entitlements: [{ key: 'partner_leads', quota: 10 }],
            limits: [{ key: 'partner_locations', value: 2 }]
        });
        expect(isProposalLineAdjusted({ line: form.lines[0]! })).toBe(false);

        form = setQuota({ form, index: 0, key: 'partner_leads', quota: 25, options });
        form = setLimit({ form, index: 0, key: 'partner_locations', value: 4, options });
        form = toggleEntitlement({
            form,
            index: 0,
            key: 'partner_profile',
            enabled: true,
            options
        });
        expect(isProposalLineAdjusted({ line: form.lines[0]! })).toBe(true);

        form = restoreLine({ form, index: 0 });
        expect(isProposalLineAdjusted({ line: form.lines[0]! })).toBe(false);
        expect(form.lines[0]?.entitlements).toEqual([{ key: 'partner_leads', quota: 10 }]);
    });

    it('replaces adjustments with the newly selected plan values', () => {
        let form = changeBasePlan({
            form: createForm(),
            index: 0,
            planVersionId: PARTNER_GOLD_ID,
            options
        });
        form = setQuota({ form, index: 0, key: 'partner_leads', quota: 99, options });
        form = changeBasePlan({ form, index: 0, planVersionId: PARTNER_SILVER_ID, options });

        expect(form.lines[0]).toMatchObject({
            planVersionId: PARTNER_SILVER_ID,
            entitlements: [{ key: 'partner_profile', quota: null }],
            limits: [{ key: 'partner_locations', value: 1 }]
        });
        expect(isProposalLineAdjusted({ line: form.lines[0]! })).toBe(false);
    });

    it('adds complements, enforces quantity and reorders items', () => {
        let form = changeBasePlan({
            form: createForm(),
            index: 0,
            planVersionId: PARTNER_GOLD_ID,
            options
        });
        form = addComplement({ form, index: 0, addonVersionId: ADDON_VERSION_ID, options });
        form = setComplementQuantity({
            form,
            index: 0,
            addonVersionId: ADDON_VERSION_ID,
            quantity: 3,
            options
        });
        form = addItem({ form, item: 'First' });
        form = addItem({ form, item: 'Second' });
        form = moveItem({ form, from: 1, to: 0 });

        expect(form.lines[0]?.complements).toEqual([
            { addonVersionId: ADDON_VERSION_ID, quantity: 3 }
        ]);
        expect(form.items).toEqual(['Second', 'First']);
    });

    it('builds an API body with exact integer centavos and full effective values', () => {
        let form = changeBasePlan({
            form: createForm(),
            index: 0,
            planVersionId: PARTNER_GOLD_ID,
            options
        });
        form = setQuota({ form, index: 0, key: 'partner_leads', quota: 11, options });
        form = {
            ...form,
            recipientName: 'Ada Lovelace',
            recipientEmail: 'ada@example.com',
            amount: '1234,56'
        };

        const body = toDraftInput({ form });
        expect(body.amountMinor).toBe(123456);
        expect(body.lines[0]?.entitlements).toEqual([{ key: 'partner_leads', quota: 11 }]);
        expect(CommercialProposalCreateInputSchema.safeParse(body).success).toBe(true);
    });

    it('reports non-blocking Tourist VIP and card bound warnings', () => {
        let form = changeBasePlan({
            form: createForm(),
            index: 0,
            planVersionId: PARTNER_GOLD_ID,
            options
        });
        form = addLine({ form, vertical: VerticalEnum.TOURIST, options });
        form = changeBasePlan({ form, index: 1, planVersionId: TOURIST_PLAN_ID, options });
        form = { ...form, amount: '50' };

        expect(getProposalFormWarnings({ form, options })).toEqual([
            'TOURIST_VIP_OVERLAP',
            'CARD_AMOUNT_OUT_OF_BOUNDS'
        ]);
        expect(getProposalFormBlockers({ form })).toEqual([]);
    });
});
