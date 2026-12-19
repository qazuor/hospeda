import { foldPlegableSet } from './fold';
import { collectFoldableSources, type ResolveEffectiveSetArgs } from './resolve-effective-set';

/**
 * The plan-only effective set of a `user + vertical` (HOS-2292): the same
 * coverage read and plegable selection as {@link resolveEffectiveSet}, with
 * every `ADDON` source removed before the fold.
 *
 * Removing the ADDON sources is what makes the add-on's own grant never count
 * as "the plan already grants it" (the HOS-3000 root cause): an owner who
 * bought an entitlement-only add-on has its key in their EFFECTIVE set, but not
 * in the PLAN-ONLY set, so the eligibility check compares against what the plan
 * alone grants.
 *
 * @param args - The effective-set arguments.
 * @returns One folded value per key, over the non-ADDON plegable sources only.
 */
export async function resolvePlanOnlySet(
    args: ResolveEffectiveSetArgs
): Promise<ReadonlyMap<string, number>> {
    const { foldable } = await collectFoldableSources(args);
    return foldPlegableSet({
        sources: foldable.filter(({ source }) => source.type !== 'ADDON')
    });
}
