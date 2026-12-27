/** HOS-3493 (D45): what a private plan gains when its public plan grows. */
import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { deriveOwnValues, type PrivatePlanComplementInput } from '@repo/verticals';
import { describe, expect, it } from 'vitest';
import {
    type PublicPlanChange,
    resolvePrivatePlanAdditions
} from '../../../src/services/plan-catalog/private-plan-additions.js';

const SUM_LIMIT = 'max_photos_per_venue';
const MAX_LIMIT = 'max_compare_items';
const FEATURE = 'respond_reviews';

const NOTHING = {
    inserts: { entitlements: [], limits: [] },
    raises: { entitlements: [], limits: [] },
    additions: []
};

const complement = (
    key: string,
    value: number,
    quantity = 1,
    entitlements: readonly string[] = []
): PrivatePlanComplementInput => ({
    addonVersionId: `addon-${key}-${value}`,
    quantity,
    entitlements,
    limits: [{ key, value }]
});

const change = (patch: Partial<PublicPlanChange>): PublicPlanChange => ({
    entitlements: [],
    limits: [],
    ...patch
});

/** One own limit against one public limit change. */
const onLimit = (input: {
    readonly own?: number;
    readonly value: number;
    readonly previousValue?: number;
    readonly key?: string;
    readonly complements?: readonly PrivatePlanComplementInput[];
}) => {
    const key = input.key ?? SUM_LIMIT;
    return resolvePrivatePlanAdditions({
        own: {
            entitlements: [],
            limits: input.own === undefined ? [] : [{ key, value: input.own }]
        },
        complements: input.complements ?? [],
        change: change({
            limits: [{ key, value: input.value, previousValue: input.previousValue }]
        })
    });
};

/** One own quota (`undefined`: the entitlement is absent) against one public change. */
const onQuota = (input: {
    readonly own?: number | null;
    readonly planQuota: number | null;
    readonly previousQuota?: number;
    readonly complements?: readonly PrivatePlanComplementInput[];
}) =>
    resolvePrivatePlanAdditions({
        own: {
            entitlements: input.own === undefined ? [] : [{ key: FEATURE, planQuota: input.own }],
            limits: []
        },
        complements: input.complements ?? [],
        change: change({
            entitlements: [
                { key: FEATURE, planQuota: input.planQuota, previousQuota: input.previousQuota }
            ]
        })
    });

const limitRaise = (value: number, key = SUM_LIMIT) => ({
    ...NOTHING,
    raises: { entitlements: [], limits: [{ key, value }] },
    additions: [{ kind: 'LIMIT', key, value }]
});
const limitInsert = (value: number, key = SUM_LIMIT) => ({
    ...NOTHING,
    inserts: { entitlements: [], limits: [{ key, value }] },
    additions: [{ kind: 'LIMIT', key, value }]
});

describe('AC-17.5: the public plan raises a limit from 10 to 20', () => {
    it.each([
        [10, 20],
        [15, 20]
    ])('an own %i gets %i', (own, stored) => {
        expect(onLimit({ own, value: 20, previousValue: 10 })).toEqual(limitRaise(stored));
    });

    it.each([5, 9, 20, 30, UNLIMITED_LIMIT_VALUE])('an own %i stays', (own) => {
        expect(onLimit({ own, value: 20, previousValue: 10 })).toEqual(NOTHING);
    });

    it('follows the public plan up to unlimited', () => {
        expect(onLimit({ own: 15, value: UNLIMITED_LIMIT_VALUE, previousValue: 10 })).toEqual(
            limitRaise(UNLIMITED_LIMIT_VALUE)
        );
    });
});

describe('AC-17.6: complements', () => {
    const pack = [complement(SUM_LIMIT, 20, 2)];

    it('stores 60 and reads an own value of 20 when 10 + 40 meets a raise from 10 to 20', () => {
        const stored = {
            entitlements: [],
            limits: [{ key: SUM_LIMIT, value: 50 }],
            complements: pack
        };
        const result = resolvePrivatePlanAdditions({
            own: {
                entitlements: deriveOwnValues(stored).ownEntitlements,
                limits: deriveOwnValues(stored).ownLimits
            },
            complements: pack,
            change: change({ limits: [{ key: SUM_LIMIT, value: 20, previousValue: 10 }] })
        });

        expect(result).toEqual(limitRaise(60));
        expect(
            deriveOwnValues({ ...stored, limits: result.raises.limits }).ownLimits
        ).toMatchObject([{ key: SUM_LIMIT, value: 20 }]);
    });

    it('compares the own value, not the stored one', () => {
        // Stored 45, above the new 20; own 5, below the old 10: staff lowered it.
        expect(onLimit({ own: 5, value: 20, previousValue: 10, complements: pack })).toEqual(
            NOTHING
        );
    });

    it('adds the complement to an absent SUM limit, as a raise when a row is stored', () => {
        expect(onLimit({ value: 10, complements: pack })).toEqual(limitRaise(50));
    });

    it('keeps the greater value of a MAX limit', () => {
        const max = (value: number) => [complement(MAX_LIMIT, value)];
        expect(onLimit({ key: MAX_LIMIT, value: 3, complements: max(5) })).toEqual(NOTHING);
        expect(onLimit({ key: MAX_LIMIT, value: 8, complements: max(5) })).toEqual(
            limitRaise(8, MAX_LIMIT)
        );
        expect(
            onLimit({
                key: MAX_LIMIT,
                own: 5,
                value: 4,
                previousValue: 2,
                complements: max(5)
            })
        ).toEqual(NOTHING);
    });

    it('stays unlimited under an unlimited complement', () => {
        expect(
            onLimit({
                own: 10,
                value: 20,
                previousValue: 10,
                complements: [complement(SUM_LIMIT, UNLIMITED_LIMIT_VALUE)]
            })
        ).toEqual(NOTHING);
    });

    it('refuses a finite sum that would read as unlimited', () => {
        expect(() =>
            onLimit({
                own: 10,
                value: UNLIMITED_LIMIT_VALUE - 1,
                previousValue: 10,
                complements: pack
            })
        ).toThrowError(expect.objectContaining({ reason: 'PRIVATE_PLAN_INVALID_VALUES' }));
    });
});

describe('AC-17.7: never less', () => {
    it.each([5, 10, 20, 30])('an own limit of %i ignores a cut from 20 to 10', (own) => {
        expect(onLimit({ own, value: 10, previousValue: 20 })).toEqual(NOTHING);
    });

    it('ignores a lower quota and a quota on an unlimited feature', () => {
        expect(onQuota({ own: 5, planQuota: 3, previousQuota: 5 })).toEqual(NOTHING);
        expect(onQuota({ own: null, planQuota: 3, previousQuota: 5 })).toEqual(NOTHING);
        expect(onQuota({ own: null, planQuota: 3 })).toEqual(NOTHING);
    });

    it('keeps what the public plan no longer lists', () => {
        expect(
            resolvePrivatePlanAdditions({
                own: {
                    entitlements: [{ key: FEATURE, planQuota: null }],
                    limits: [{ key: SUM_LIMIT, value: 10 }]
                },
                complements: [],
                change: change({})
            })
        ).toEqual(NOTHING);
    });
});

describe('keys new in the public plan', () => {
    it('adds an absent limit with the public value', () => {
        expect(onLimit({ value: 10 })).toEqual(limitInsert(10));
        expect(onLimit({ value: 20, previousValue: 10 })).toEqual(limitInsert(20));
    });

    it('leaves a limit staff had already set, even when the public one is greater', () => {
        expect(onLimit({ own: 5, value: 20 })).toEqual(NOTHING);
    });

    it('adds an absent feature, with a trial quota of 0 only when it is metered', () => {
        const insert = (planQuota: number | null, trialQuota: 0 | null) => ({
            ...NOTHING,
            inserts: { entitlements: [{ key: FEATURE, planQuota, trialQuota }], limits: [] },
            additions: [{ kind: 'FEATURE', key: FEATURE, value: planQuota }]
        });
        expect(onQuota({ planQuota: 3 })).toEqual(insert(3, 0));
        expect(onQuota({ planQuota: null })).toEqual(insert(null, null));
    });

    it('leaves a feature the plan already had, own or from a complement', () => {
        expect(onQuota({ own: 1, planQuota: 3 })).toEqual(NOTHING);
        expect(onQuota({ own: 1, planQuota: null })).toEqual(NOTHING);
        expect(
            onQuota({ planQuota: 3, complements: [complement(SUM_LIMIT, 1, 1, [FEATURE])] })
        ).toEqual(NOTHING);
    });

    it('never adds a limit counted over the trial window: agreements have no trial', () => {
        expect(onLimit({ key: 'max_whatsapp_interactions_per_trial', value: 5 })).toEqual(NOTHING);
    });
});

describe('quota raises of a feature the plan has', () => {
    const raise = (planQuota: number | null) => ({
        ...NOTHING,
        raises: { entitlements: [{ key: FEATURE, planQuota }], limits: [] },
        additions: [{ kind: 'FEATURE', key: FEATURE, value: planQuota }]
    });

    it('follows the limit rule', () => {
        expect(onQuota({ own: 3, planQuota: 6, previousQuota: 3 })).toEqual(raise(6));
        expect(onQuota({ own: 5, planQuota: 6, previousQuota: 3 })).toEqual(raise(6));
        expect(onQuota({ own: 2, planQuota: 6, previousQuota: 3 })).toEqual(NOTHING);
        expect(onQuota({ own: 9, planQuota: 6, previousQuota: 3 })).toEqual(NOTHING);
        expect(onQuota({ own: null, planQuota: 6, previousQuota: 3 })).toEqual(NOTHING);
    });

    it('follows a quota that becomes unlimited', () => {
        expect(onQuota({ own: 3, planQuota: null, previousQuota: 3 })).toEqual(raise(null));
        expect(onQuota({ own: 2, planQuota: null, previousQuota: 3 })).toEqual(NOTHING);
    });
});

it('adds nothing when the same launch runs again', () => {
    const launch = change({
        entitlements: [{ key: FEATURE, planQuota: 6, previousQuota: 3 }],
        limits: [
            { key: SUM_LIMIT, value: 20, previousValue: 10 },
            { key: MAX_LIMIT, value: 4 }
        ]
    });
    const complements = [complement(SUM_LIMIT, 40)];
    const first = resolvePrivatePlanAdditions({
        own: {
            entitlements: [{ key: FEATURE, planQuota: 3 }],
            limits: [{ key: SUM_LIMIT, value: 10 }]
        },
        complements,
        change: launch
    });
    expect(first.additions).toEqual([
        { kind: 'FEATURE', key: FEATURE, value: 6 },
        { kind: 'LIMIT', key: MAX_LIMIT, value: 4 },
        { kind: 'LIMIT', key: SUM_LIMIT, value: 60 }
    ]);

    const own = deriveOwnValues({
        entitlements: first.raises.entitlements,
        limits: [...first.raises.limits, ...first.inserts.limits],
        complements
    });
    expect(
        resolvePrivatePlanAdditions({
            own: { entitlements: own.ownEntitlements, limits: own.ownLimits },
            complements,
            change: launch
        })
    ).toEqual(NOTHING);
});
