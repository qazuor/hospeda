import {
    CommercialProposalCreateInputSchema,
    type CommercialProposalDetail,
    CommercialProposalDraftUpdateInputSchema,
    type CommercialProposalOptions,
    type CommercialProposalVersion,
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
import {
    proposalFormFromDetail,
    toDraftInput,
    toDraftUpdateInput
} from '@/features/billing-proposals/lib/proposal-form-mapping';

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
    const selected = () =>
        changeBasePlan({ form: createForm(), index: 0, planVersionId: PARTNER_GOLD_ID, options });
    const version = (versionNumber: number): CommercialProposalVersion => ({
        id: PARTNER_GOLD_ID,
        versionNumber,
        status: 'DRAFT',
        recipientName: `Client ${versionNumber}`,
        recipientEmail: 'ada@example.com',
        recipientCompany: null,
        locale: 'es',
        content: {
            schemaVersion: 1,
            items: ['Saved item'],
            lines: [
                {
                    vertical: VerticalEnum.PARTNER,
                    planId: PARTNER_PLAN_ID,
                    planVersionId: PARTNER_GOLD_ID,
                    planName: 'Gold',
                    adjusted: true,
                    entitlements: [{ key: 'partner_leads', label: 'Leads', quota: 99 }],
                    limits: [{ key: 'partner_locations', label: 'Locations', value: 2 }],
                    complements: []
                }
            ]
        },
        amountMinor: 123456,
        currency: 'ARS',
        cycle: 'monthly',
        paymentMethod: 'CARD',
        validityDays: 15,
        conditionsText: 'Saved conditions',
        validUntil: null,
        issuedAt: null,
        issuedByName: null,
        createdByName: null,
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        document: null,
        sends: []
    });
    const detail = (versions: CommercialProposalVersion[]): CommercialProposalDetail => ({
        id: PARTNER_PLAN_ID,
        number: 1,
        status: 'DRAFT',
        showsOutcome: null,
        linkedUserId: TOURIST_PLAN_ID,
        outcome: null,
        outcomeVersionNumber: null,
        outcomeNote: null,
        outcomeAt: null,
        outcomeByName: null,
        erasedAt: null,
        createdAt: new Date('2026-12-01'),
        updatedAt: new Date('2026-12-01'),
        versions,
        draftLineBases: [
            {
                planVersionId: PARTNER_GOLD_ID,
                entitlements: [{ key: 'partner_leads', quota: 10 }],
                limits: [{ key: 'partner_locations', value: 2 }]
            }
        ],
        warnings: [],
        defaultEmail: null
    });

    it('hydrates saved drafts without suggestions and preserves conditions and linked account', () => {
        const form = proposalFormFromDetail({ detail: detail([version(1)]), options });
        expect(form.lines).toHaveLength(1);
        expect(form.lines[0]?.suggested).toBe(false);
        expect(form.conditions).toBe('keep');
        expect(form.conditionsText).toBe('Saved conditions');
        expect(form.validityDays).toBe(15);
        expect(form.linkedUserId).toBe(TOURIST_PLAN_ID);
        expect(form.amount).toBe('1234.56');
    });

    it('selects the highest version number regardless of response ordering', () => {
        for (const versions of [
            [version(2), version(1)],
            [version(1), version(2)]
        ]) {
            expect(
                proposalFormFromDetail({ detail: detail(versions), options }).recipientName
            ).toBe('Client 2');
        }
        expect(
            proposalFormFromDetail({
                detail: detail([version(2), version(1)]),
                options,
                version: version(1)
            }).recipientName
        ).toBe('Client 1');
    });

    it('preserves stored adjustments when the original plan is unavailable', () => {
        const form = proposalFormFromDetail({
            detail: { ...detail([version(1)]), draftLineBases: [null] },
            options: { ...options, verticals: [] }
        });
        expect(isProposalLineAdjusted({ line: form.lines[0]! })).toBe(true);
        expect(restoreLine({ form, index: 0 })).toEqual(form);
    });

    it('creates and updates strict bodies with explicit items and separate account linkage', () => {
        const form = {
            ...selected(),
            recipientName: 'Ada',
            recipientEmail: 'ada@example.com',
            amount: '12.34',
            linkedUserId: TOURIST_PLAN_ID
        };
        const create = toDraftInput({ form });
        expect(CommercialProposalCreateInputSchema.safeParse(create).success).toBe(true);
        expect(create.linkedUserId).toBe(TOURIST_PLAN_ID);
        const update = toDraftUpdateInput({ form, expectedUpdatedAt: '2026-12-01T00:00:00.000Z' });
        expect(CommercialProposalDraftUpdateInputSchema.safeParse(update).success).toBe(true);
        expect(update).not.toHaveProperty('linkedUserId');
        expect(update.items).toEqual([]);
        expect(update.expectedUpdatedAt).toBe('2026-12-01T00:00:00.000Z');
    });

    it('restores the previous quota on toggle and forgets it when restoring the plan', () => {
        let form = selected();
        for (const quota of [10, 27, null]) {
            form = setQuota({ form, index: 0, key: 'partner_leads', quota, options });
            form = toggleEntitlement({
                form,
                index: 0,
                key: 'partner_leads',
                enabled: false,
                options
            });
            form = toggleEntitlement({
                form,
                index: 0,
                key: 'partner_leads',
                enabled: true,
                options
            });
            expect(form.lines[0]?.entitlements).toEqual([{ key: 'partner_leads', quota }]);
        }
        form = restoreLine({ form, index: 0 });
        form = toggleEntitlement({ form, index: 0, key: 'partner_leads', enabled: false, options });
        form = toggleEntitlement({ form, index: 0, key: 'partner_leads', enabled: true, options });
        expect(form.lines[0]?.entitlements[0]?.quota).toBe(10);
    });

    it('removes an absent base limit again when its value returns to zero', () => {
        const extended = {
            ...options,
            verticals: options.verticals.map((entry) => ({
                ...entry,
                limits: [...entry.limits, { key: 'extra', label: 'Extra' }]
            }))
        };
        let form = setLimit({
            form: selected(),
            index: 0,
            key: 'extra',
            value: 3,
            options: extended
        });
        form = setLimit({ form, index: 0, key: 'extra', value: 0, options: extended });
        expect(isProposalLineAdjusted({ line: form.lines[0]! })).toBe(false);
        expect(form.lines[0]?.limits.some((entry) => entry.key === 'extra')).toBe(false);
    });
    it('suggests Partner without choosing a plan only for a new proposal', () => {
        const form = createForm();

        expect(form.validityDays).toBe(30);
        expect(form.lines).toMatchObject([
            { vertical: VerticalEnum.PARTNER, planVersionId: null, suggested: true }
        ]);
        expect(getProposalFormBlockers({ form })).toEqual(['lines.0.planVersionId', 'amount']);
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
