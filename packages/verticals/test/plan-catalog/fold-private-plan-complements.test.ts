import { getCatalogKey, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_ADDON_CATALOG } from '../../../../scripts/production-catalog/commercial-catalog';
import { foldPlegableSet } from '../../src/effective-set/fold';
import {
    deriveOwnValues,
    foldPrivatePlanComplements,
    maxComplementQuantity,
    type PrivatePlanComplementInput
} from '../../src/plan-catalog/fold-private-plan-complements';
import { addon, grant, subscription } from '../effective-set/sources';

const key = 'max_photos_per_venue';
const photos: PrivatePlanComplementInput = {
    addonVersionId: 'photos',
    quantity: 2,
    entitlements: [],
    limits: [{ key, value: 20 }]
};

describe('private complement folding', () => {
    it('M3: folds a large valid SUM quantity without allocating per unit', () => {
        const original = Array.from;
        const allocation = vi.spyOn(Array, 'from').mockImplementation((items, ...rest) => {
            if (Number(Reflect.get(Object(items), 'length')) > 1000) {
                throw new Error('Per-unit allocation exceeds the deterministic test budget');
            }
            return Reflect.apply(original, Array, [items, ...rest]);
        });
        let result: ReturnType<typeof foldPrivatePlanComplements>;
        try {
            result = foldPrivatePlanComplements({
                entitlements: [],
                limits: [],
                complements: [
                    { ...photos, quantity: UNLIMITED_LIMIT_VALUE - 1, limits: [{ key, value: 1 }] }
                ]
            });
        } finally {
            allocation.mockRestore();
        }
        expect(result).toEqual({
            ok: true,
            entitlements: [],
            limits: [{ key, value: UNLIMITED_LIMIT_VALUE - 1 }]
        });
    });
    it('M3: large quantities preserve overflow and absorbing unlimited sources', () => {
        const complement = {
            ...photos,
            quantity: UNLIMITED_LIMIT_VALUE,
            limits: [{ key, value: 1 }]
        };
        expect(
            foldPrivatePlanComplements({ entitlements: [], limits: [], complements: [complement] })
        ).toEqual({ ok: false, reason: 'OVERFLOW', key });
        expect(
            foldPrivatePlanComplements({
                entitlements: [],
                limits: [{ key, value: UNLIMITED_LIMIT_VALUE }],
                complements: [complement]
            })
        ).toMatchObject({ ok: true, limits: [{ key, value: UNLIMITED_LIMIT_VALUE }] });
        expect(
            foldPrivatePlanComplements({
                entitlements: [],
                limits: [],
                complements: [{ ...complement, limits: [{ key, value: UNLIMITED_LIMIT_VALUE }] }]
            })
        ).toMatchObject({ ok: true, limits: [{ key, value: UNLIMITED_LIMIT_VALUE }] });
    });
    it('M5: sorts entitlements independently of insertion order', () => {
        const entitlements = [
            { key: 'view_basic_stats', planQuota: null },
            { key: 'view_advanced_stats', planQuota: 5 }
        ];
        const result = foldPrivatePlanComplements({ entitlements, limits: [], complements: [] });
        expect(result).toEqual({
            ok: true,
            entitlements: [entitlements[1], entitlements[0]],
            limits: []
        });
        expect(
            deriveOwnValues({ entitlements, limits: [], complements: [] }).ownEntitlements.map(
                ({ key }) => key
            )
        ).toEqual(['view_advanced_stats', 'view_basic_stats']);
    });
    it('M5: a MAX limit not granted by any complement explicitly carries false', () => {
        const own = deriveOwnValues({
            entitlements: [],
            limits: [{ key: 'max_compare_items', value: 10 }],
            complements: [photos]
        });
        expect(own.ownLimits).toEqual([
            { key: 'max_compare_items', value: 10, alsoFromComplement: false }
        ]);
    });
    it('AC-14.1: stores 10 + 2 x 20 as 50', () => {
        expect(
            foldPrivatePlanComplements({
                entitlements: [],
                limits: [{ key, value: 10 }],
                complements: [photos]
            })
        ).toEqual({ ok: true, entitlements: [], limits: [{ key, value: 50 }] });
    });
    it('AC-14.2: unlimited absorbs, and a missing base counts as zero', () => {
        expect(
            foldPrivatePlanComplements({
                entitlements: [],
                limits: [{ key, value: UNLIMITED_LIMIT_VALUE }],
                complements: [photos]
            })
        ).toMatchObject({ ok: true, limits: [{ key, value: UNLIMITED_LIMIT_VALUE }] });
        expect(
            foldPrivatePlanComplements({ entitlements: [], limits: [], complements: [photos] })
        ).toMatchObject({ ok: true, limits: [{ key, value: 40 }] });
        expect(
            foldPrivatePlanComplements({
                entitlements: [],
                limits: [{ key, value: 10 }],
                complements: [{ ...photos, limits: [{ key, value: UNLIMITED_LIMIT_VALUE }] }]
            })
        ).toMatchObject({ ok: true, limits: [{ key, value: UNLIMITED_LIMIT_VALUE }] });
    });
    it('AC-14.3: refuses a finite sum reaching or exceeding the sentinel', () => {
        for (const base of [UNLIMITED_LIMIT_VALUE - 40, UNLIMITED_LIMIT_VALUE - 39]) {
            expect(
                foldPrivatePlanComplements({
                    entitlements: [],
                    limits: [{ key, value: base }],
                    complements: [photos]
                })
            ).toEqual({ ok: false, reason: 'OVERFLOW', key });
        }
    });
    it('AC-14.5: entitlements and MAX limits permit only one unit', () => {
        for (const complement of [
            { ...photos, entitlements: ['view_statistics'] },
            { ...photos, limits: [{ key: 'max_compare_items', value: 10 }] }
        ]) {
            expect(maxComplementQuantity(complement)).toBe(1);
            expect(
                foldPrivatePlanComplements({
                    entitlements: [],
                    limits: [],
                    complements: [complement]
                })
            ).toEqual({ ok: false, reason: 'QUANTITY_NOT_ALLOWED', addonVersionId: 'photos' });
        }
        expect(maxComplementQuantity(photos)).toBeNull();
    });
    it('drops an entitlement quota and keeps the highest MAX value', () => {
        expect(
            foldPrivatePlanComplements({
                entitlements: [{ key: 'view_statistics', planQuota: 5 }],
                limits: [{ key: 'max_compare_items', value: 15 }],
                complements: [
                    {
                        ...photos,
                        quantity: 1,
                        entitlements: ['view_statistics'],
                        limits: [{ key: 'max_compare_items', value: 10 }]
                    }
                ]
            })
        ).toEqual({
            ok: true,
            entitlements: [{ key: 'view_statistics', planQuota: null }],
            limits: [{ key: 'max_compare_items', value: 15 }]
        });
    });
    it('AC-14.7: derives own values, retains inseparable grants and round-trips in stable key order', () => {
        const complements = [
            photos,
            {
                addonVersionId: 'max',
                quantity: 1,
                entitlements: ['view_statistics'],
                limits: [{ key: 'max_compare_items', value: 10 }]
            }
        ];
        const folded = foldPrivatePlanComplements({
            entitlements: [],
            limits: [{ key, value: 10 }],
            complements
        });
        expect(folded.ok).toBe(true);
        if (!folded.ok) throw new Error('Expected valid fold');
        const own = deriveOwnValues({ ...folded, complements });
        expect(own.ownLimits).toEqual([
            { key: 'max_compare_items', value: 10, alsoFromComplement: true },
            { key, value: 10, alsoFromComplement: false }
        ]);
        expect(own.ownEntitlements).toEqual([
            { key: 'view_statistics', planQuota: null, alsoFromComplement: true }
        ]);
        const input = {
            entitlements: own.ownEntitlements.map(({ key, planQuota }) => ({ key, planQuota })),
            limits: own.ownLimits.map(({ key, value }) => ({ key, value }))
        };
        expect(foldPrivatePlanComplements({ ...input, complements })).toEqual(folded);
        expect(foldPrivatePlanComplements({ ...input, complements: [] })).toMatchObject({
            ok: true,
            limits: input.limits
        });
    });
    it('derives SUM zero without deleting its row and retains unlimited', () => {
        for (const [stored, expected] of [
            [40, 0],
            [UNLIMITED_LIMIT_VALUE, UNLIMITED_LIMIT_VALUE]
        ]) {
            expect(
                deriveOwnValues({
                    entitlements: [{ key: 'view_statistics', planQuota: null }],
                    limits: [{ key, value: stored as number }],
                    complements: [photos]
                })
            ).toEqual({
                ownEntitlements: [
                    { key: 'view_statistics', planQuota: null, alsoFromComplement: false }
                ],
                ownLimits: [{ key, value: expected, alsoFromComplement: false }]
            });
        }
    });
    for (const entry of PRODUCTION_ADDON_CATALOG) {
        it(`matches foldPlegableSet for ${entry.slug}`, () => {
            const complement = { addonVersionId: entry.slug, quantity: 1, ...entry.version };
            const grants = [
                ...entry.version.entitlements.map((key) =>
                    grant({ key, value: Number.POSITIVE_INFINITY, strategy: 'MAX' })
                ),
                ...entry.version.limits.map(({ key, value }) =>
                    grant({
                        key,
                        value,
                        strategy: getCatalogKey({ key })?.aggregationStrategy ?? 'SUM'
                    })
                )
            ];
            const expected = foldPlegableSet({
                sources: [subscription([]), addon({ scope: 'USER', grants })]
            });
            const folded = foldPrivatePlanComplements({
                entitlements: [],
                limits: [],
                complements: [complement]
            });
            if (!folded.ok) throw new Error('Expected valid catalog fold');
            for (const row of folded.limits) expect(row.value).toBe(expected.get(row.key));
            for (const row of folded.entitlements) {
                expect(row.planQuota).toBeNull();
                expect(expected.get(row.key)).toBe(Number.POSITIVE_INFINITY);
            }
        });
    }
});
