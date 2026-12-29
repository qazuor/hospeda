import type { CoverageArgs } from '@repo/billing-verticals-contract';
import { type ResolveEffectiveSetArgs, resolveEffectiveSet } from './resolve-effective-set';

/** The limit an owner will hold once a queued plan change takes effect. */
export type LimitAfterPlanChange = (input: {
    readonly userId: string;
    readonly vertical: CoverageArgs['vertical'];
    readonly key: string;
    readonly targetPlanVersionId: string;
    /** When the change takes effect: a source that ends by then no longer adds. */
    readonly effectiveAt: Date;
}) => Promise<number | null>;

/**
 * Folds one limit key exactly as the effective set does, with the subscription's plan replaced by
 * the target one. The add-ons (and any other title) that outlive the change keep adding to it, so
 * the answer is the limit the publication recalculation will apply after the change.
 *
 * @param args - The effective-set readers plus the key, the target plan version and its date
 * @returns The folded limit, or `null` when no source declares the key
 */
export async function resolveLimitAfterPlanChange(
    args: ResolveEffectiveSetArgs & Omit<Parameters<LimitAfterPlanChange>[0], 'userId' | 'vertical'>
): Promise<number | null> {
    const { key, targetPlanVersionId, effectiveAt, billing, ...rest } = args;
    const { entries } = await resolveEffectiveSet({
        ...rest,
        billing: {
            coverage: async (input) => {
                const coverage = await billing.coverage(input);
                if (input.vertical !== args.vertical) return coverage;
                return {
                    ...coverage,
                    sources: coverage.sources.flatMap((source) => {
                        if (source.type === 'SUBSCRIPTION')
                            return [
                                {
                                    ...source,
                                    reference: {
                                        kind: 'PLAN_VERSION' as const,
                                        planVersionId: targetPlanVersionId
                                    }
                                }
                            ];
                        const ended =
                            source.until instanceof Date &&
                            source.until.getTime() <= effectiveAt.getTime();
                        return ended ? [] : [source];
                    })
                };
            }
        }
    });
    return entries.find((entry) => entry.key === key)?.value ?? null;
}
