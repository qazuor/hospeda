/**
 * The fold of the plegable set (HOS-1439, V3, AC:V3:1; `V/15` §2): each key is
 * aggregated with the strategy its catalog declares.
 *
 * The strategy is a property of the KEY, declared once in the catalog
 * (`V/15` §2.2 and §2.3): it never travels with a plan, so two plans of one
 * vertical cannot declare different strategies for the same key. The fold
 * therefore reads it from the catalog with the key and never trusts the first
 * source it happens to see. A key the catalog does not declare (today `MIN` and
 * `BEST_DECLARED` have no catalog key, Coord-12) has no catalog strategy to
 * read: the fold then uses the strategy its sources unanimously declare and
 * refuses a contradiction, so its result never depends on the order the sources
 * arrive in either way.
 *
 * A TRIAL contributes nothing when a live SUBSCRIPTION title exists in this
 * vertical's source set; it contributes again when that title disappears.
 * The four strategies fold the SAME set — the one that survives the discard of
 * {@link selectPlegableSources}, not the one `cobertura` returns. `SUM` adds
 * every source; the three "does not accumulate" strategies are one rule said
 * three times, "the most favorable source wins", and only how "favorable" is
 * defined changes: `MAX` the highest, `MIN` the lowest, `BEST_DECLARED` the
 * best under the order the key declares.
 *
 * Under `SUM` the catalog's "unlimited" sentinel ({@link UNLIMITED_LIMIT_VALUE})
 * is ABSORBING (HOS-2403, clarification of M-ENT-01): one unlimited source makes
 * the aggregate unlimited, so it folds to the sentinel itself, never to
 * sentinel + n. `MAX` and `MIN` need no rule: they already pick one value.
 *
 * `BEST_DECLARED` has no declared order in the catalog yet, so the fold refuses
 * it with the same {@link UndecidableKeyError} the change verdict uses
 * (Coord-12, 2026-10-08) instead of guessing one: inventing the order would be
 * deciding product without the owner, and leaving the branch unimplemented would
 * be a silent hole. The key that adds the first `BEST_DECLARED` order replaces
 * this refusal with the comparison.
 */
import {
    type AggregationStrategy,
    getCatalogKey,
    isUnlimitedLimit,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import { UndecidableKeyError } from '../plan-catalog/errors';
import { ContradictoryStrategyError } from './errors';
import { selectPlegableSources } from './plegable';
import type { FoldableSource } from './types';

/** One key accumulated across the plegable sources: the strategies declared and the values. */
interface KeyAccumulator {
    readonly declared: AggregationStrategy[];
    readonly values: number[];
}

/**
 * Resolves the strategy that folds one key.
 *
 * The catalog is authoritative whenever it declares the key: the strategy is
 * the key's, not the source's, so the strategies the sources carry are ignored
 * and the fold cannot depend on which source it saw first. A key the catalog
 * does not declare is resolved from its sources only when they agree; a
 * contradiction is refused, never decided by order.
 *
 * @param args - Resolution input.
 * @param args.key - The key being folded.
 * @param args.declared - The strategies the plegable sources declare for it.
 * @returns The strategy the key is folded with.
 * @throws ContradictoryStrategyError if an uncatalogued key is declared with
 * two different strategies.
 */
function resolveStrategy(args: {
    readonly key: string;
    readonly declared: readonly AggregationStrategy[];
}): AggregationStrategy {
    const catalogKey = getCatalogKey({ key: args.key });
    if (catalogKey) return catalogKey.aggregationStrategy;

    const [first, ...rest] = args.declared;
    if (first === undefined) {
        throw new UndecidableKeyError({
            key: args.key,
            reason: 'no source grants it and the catalog does not declare it'
        });
    }
    for (const strategy of rest) {
        if (strategy !== first) {
            throw new ContradictoryStrategyError({ key: args.key, strategies: args.declared });
        }
    }
    return first;
}

/**
 * Folds one key's values with its declared strategy.
 *
 * @param args - Fold input.
 * @param args.key - The key, for the refusal of an unrankable one.
 * @param args.values - The values the plegable sources grant for the key.
 * @param args.strategy - The strategy the key declares.
 * @returns The folded value.
 * @throws UndecidableKeyError if the key declares `BEST_DECLARED`
 */
function foldKey(args: {
    readonly key: string;
    readonly values: readonly number[];
    readonly strategy: AggregationStrategy;
}): number {
    switch (args.strategy) {
        case 'SUM':
            if (args.values.some((value) => isUnlimitedLimit({ value }))) {
                return UNLIMITED_LIMIT_VALUE;
            }
            return args.values.reduce((total, value) => total + value, 0);
        case 'MAX':
            return Math.max(...args.values);
        case 'MIN':
            return Math.min(...args.values);
        case 'BEST_DECLARED':
            throw new UndecidableKeyError({
                key: args.key,
                reason: 'its strategy is BEST_DECLARED and no order of values is declared'
            });
    }
}

/**
 * Folds a per-listing delta onto an already folded value of one key (HOS-2669): the two-tranche
 * fold of contract section 2.7. Every strategy is associative, so folding the cached
 * `user + vertical` value with the grants of the `LISTING` sources of one listing equals folding
 * all of them together. An absent base reads as `0` (SUM) or is left out (MAX/MIN), as it would
 * be had no source granted the key.
 *
 * @param args.key - The key being folded.
 * @param args.base - The cached folded value of the key, `undefined` when no source grants it.
 * @param args.deltas - What the listing's own sources grant of the key.
 * @returns The value for that listing, or `undefined` when neither base nor deltas exist.
 * @throws ContradictoryStrategyError if an uncatalogued key is declared with two strategies
 * @throws UndecidableKeyError if the key declares `BEST_DECLARED`
 */
export function foldListingDelta(args: {
    readonly key: string;
    readonly base: number | undefined;
    readonly deltas: readonly { readonly value: number; readonly strategy: AggregationStrategy }[];
}): number | undefined {
    if (args.deltas.length === 0) return args.base;
    const strategy = resolveStrategy({
        key: args.key,
        declared: args.deltas.map(({ strategy }) => strategy)
    });
    const values = [
        ...(args.base === undefined ? [] : [args.base]),
        ...args.deltas.map(({ value }) => value)
    ];
    return foldKey({ key: args.key, values, strategy });
}

/**
 * Folds the plegable set of a `user + vertical`.
 *
 * @param args.sources - The live coverage sources with their values already resolved.
 * @returns One value per folded key; the trial overrides and the ratchet are
 * never sources here (`V/15` §2: they act later, not in this aggregation).
 * @throws UndecidableKeyError if a folded key declares `BEST_DECLARED`
 * @throws ContradictoryStrategyError if an uncatalogued key is declared with
 * two different strategies
 */
export function foldPlegableSet({
    sources
}: {
    readonly sources: readonly FoldableSource[];
}): ReadonlyMap<string, number> {
    const plegable = selectPlegableSources({ sources });
    const byKey = new Map<string, KeyAccumulator>();
    for (const { grants } of plegable) {
        for (const grant of grants) {
            const accumulator = byKey.get(grant.key);
            if (accumulator) {
                accumulator.declared.push(grant.strategy);
                accumulator.values.push(grant.value);
            } else {
                byKey.set(grant.key, { declared: [grant.strategy], values: [grant.value] });
            }
        }
    }

    const folded = new Map<string, number>();
    for (const [key, accumulator] of byKey) {
        const strategy = resolveStrategy({ key, declared: accumulator.declared });
        folded.set(key, foldKey({ key, values: accumulator.values, strategy }));
    }
    return folded;
}
