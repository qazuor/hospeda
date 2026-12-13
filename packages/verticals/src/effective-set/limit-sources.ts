import type { CoverageSource } from '@repo/billing-verticals-contract';
import { selectPlegableSources } from './plegable';
import { collectFoldableSources, type ResolveEffectiveSetArgs } from './resolve-effective-set';

/**
 * One folded source that contributes a positive value to one limit key
 * (HOS-2783 spec 6.8): its coverage type, the plan or add-on version it points
 * at, and the value it adds. A pre-trial (`TRIAL` not yet started) reads as
 * `BASE`, exactly as {@link resolveEffectiveLimitBreakdown} reports it.
 */
export interface LimitSource {
    readonly type: CoverageSource['type'];
    readonly reference: CoverageSource['reference'];
    readonly value: number;
}

/**
 * Lists, per folded source, what each one contributes to `key`: the sibling of
 * `resolveEffectiveLimitBreakdown` that keeps each source apart (and its
 * reference) instead of grouping by kind. It reuses the same coverage read and
 * plegable selection, so a trial superseded by a subscription, or a complement
 * with no live title, never appears. It does NOT change the fold or the limit.
 *
 * @param args - The effective-set arguments plus the limit `key`.
 * @returns The sources with a value > 0, in coverage order.
 */
export async function resolveLimitSources(
    args: ResolveEffectiveSetArgs & { readonly key: string }
): Promise<readonly LimitSource[]> {
    const { foldable } = await collectFoldableSources(args);
    const selected = selectPlegableSources({ sources: foldable });
    return selected.flatMap(({ source, grants }): LimitSource[] => {
        const value = grants
            .filter((grant) => grant.key === args.key)
            .reduce((sum, grant) => sum + grant.value, 0);
        if (value <= 0) return [];
        const type =
            source.type === 'TRIAL' && source.since === 'NOT_STARTED' ? 'BASE' : source.type;
        return [{ type, reference: source.reference, value }];
    });
}
