import { getCatalogKey, isUnlimitedLimit, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { foldListingDelta } from '../effective-set/fold';
import { UndecidableKeyError } from './errors';

/** An add-on version's effects selected as part of a private plan. */
export interface PrivatePlanComplementInput {
    readonly addonVersionId: string;
    readonly quantity: number;
    readonly entitlements: readonly string[];
    readonly limits: readonly { readonly key: string; readonly value: number }[];
}

/** Plan values, before folding or as stored when deriving own values. */
export interface PrivatePlanValuesInput {
    readonly entitlements: readonly { readonly key: string; readonly planQuota: number | null }[];
    readonly limits: readonly { readonly key: string; readonly value: number }[];
    readonly complements: readonly PrivatePlanComplementInput[];
}

function strategyFor(key: string) {
    const definition = getCatalogKey({ key });
    if (!definition) throw new UndecidableKeyError({ key, reason: 'unknown complement limit key' });
    return definition.aggregationStrategy;
}

function byKey(a: { key: string }, b: { key: string }): number {
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** Returns 1 for non-additive effects, or null when units may accumulate. */
export function maxComplementQuantity(
    input: Pick<PrivatePlanComplementInput, 'entitlements' | 'limits'>
): 1 | null {
    return input.entitlements.length > 0 ||
        input.limits.some(({ key }) => strategyFor(key) !== 'SUM')
        ? 1
        : null;
}

/** Fold result; callers translate a refusal to their transport's validation error. */
export type PrivatePlanFoldResult =
    | {
          readonly ok: true;
          readonly entitlements: PrivatePlanValuesInput['entitlements'];
          readonly limits: PrivatePlanValuesInput['limits'];
      }
    | {
          readonly ok: false;
          readonly reason: 'OVERFLOW' | 'QUANTITY_NOT_ALLOWED';
          readonly key?: string;
          readonly addonVersionId?: string;
      };

/** Folds complements once using the effective-set aggregator, without database access. */
export function foldPrivatePlanComplements(input: PrivatePlanValuesInput): PrivatePlanFoldResult {
    for (const complement of input.complements) {
        if (
            !Number.isSafeInteger(complement.quantity) ||
            complement.quantity < 1 ||
            (maxComplementQuantity(complement) === 1 && complement.quantity !== 1)
        ) {
            return {
                ok: false,
                reason: 'QUANTITY_NOT_ALLOWED',
                addonVersionId: complement.addonVersionId
            };
        }
    }
    const entitlements = new Map(input.entitlements.map((row) => [row.key, { ...row }]));
    const limits = new Map(input.limits.map((row) => [row.key, row.value]));
    const contributions = new Map<string, { value: number; quantity: number }[]>();
    for (const complement of input.complements) {
        for (const key of complement.entitlements) entitlements.set(key, { key, planQuota: null });
        for (const { key, value } of complement.limits) {
            const rows = contributions.get(key) ?? [];
            rows.push({ value, quantity: complement.quantity });
            contributions.set(key, rows);
        }
    }
    for (const [key, rows] of contributions) {
        const strategy = strategyFor(key);
        const base = limits.get(key);
        const unlimited =
            (base !== undefined && isUnlimitedLimit({ value: base })) ||
            rows.some(({ value }) => isUnlimitedLimit({ value }));
        // Check the finite total before the effective-set fold can interpret a
        // multiplied delta reaching the sentinel as an unlimited source.
        if (
            strategy === 'SUM' &&
            !unlimited &&
            rows.reduce((total, row) => total + row.value * row.quantity, base ?? 0) >=
                UNLIMITED_LIMIT_VALUE
        ) {
            return { ok: false, reason: 'OVERFLOW', key };
        }
        // SUM repeats are a multiplication, not one allocated object per unit.
        // Never multiply an unlimited sentinel; non-SUM quantities are already one.
        const deltas = rows.map(({ value, quantity }) => ({
            value: strategy === 'SUM' && !isUnlimitedLimit({ value }) ? value * quantity : value,
            strategy
        }));
        const value = foldListingDelta({ key, base, deltas });
        if (value !== undefined) {
            if (value >= UNLIMITED_LIMIT_VALUE && !unlimited)
                return { ok: false, reason: 'OVERFLOW', key };
            limits.set(key, value);
        }
    }
    return {
        ok: true,
        entitlements: [...entitlements.values()].sort(byKey),
        limits: [...limits].map(([key, value]) => ({ key, value })).sort(byKey)
    };
}

/** Derives editor values without double counting; inseparable values stay explicitly marked. */
export function deriveOwnValues(input: PrivatePlanValuesInput) {
    const entitlementKeys = new Set(input.complements.flatMap(({ entitlements }) => entitlements));
    const limits = input.complements.flatMap((complement) =>
        complement.limits.map((row) => ({ ...row, quantity: complement.quantity }))
    );
    return {
        ownEntitlements: input.entitlements
            .map((row) => ({ ...row, alsoFromComplement: entitlementKeys.has(row.key) }))
            .sort(byKey),
        ownLimits: input.limits
            .map((row) => {
                const sources = limits.filter(({ key }) => key === row.key);
                const additive = strategyFor(row.key) === 'SUM';
                const value =
                    additive && !isUnlimitedLimit({ value: row.value })
                        ? row.value -
                          sources.reduce((sum, source) => sum + source.value * source.quantity, 0)
                        : row.value;
                return { key: row.key, value, alsoFromComplement: !additive && sources.length > 0 };
            })
            .sort(byKey)
    };
}
