/**
 * HOS-2961 (owner decision, 2026-12-10): the free tourist («Turista Gratis», the tourist
 * `floor` plan) compares accommodations, up to two at a time. Tourist VIP keeps five.
 *
 * It publishes a new immutable floor version that copies the CURRENT one, read at
 * runtime (staging carries hand-published versions and prod differs, so no content is
 * hardcoded), plus the entitlement and the limit in
 * `PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT`. Every other entitlement and limit is
 * copied unchanged. The floor is not sellable, so it has no billing options to copy.
 *
 * Nobody is pinned to a floor version: the BASE coverage source reads the floor's
 * CURRENT version by role (`resolveTrialAndBaseSources`), so every free tourist gets the
 * new rows as soon as this runs, with no subscription touched. The publication is
 * validated exactly as the admin panel validates it (`validatePublication`, G-R3 and the
 * Tourist floor DO list), which is why the DO list carries both keys.
 *
 * Modelled on 0205 (HOS-2709). `contentOnly` is deliberate: a fresh database applies
 * 0144 first and 0191 before this, then this migration runs for real instead of
 * baseline-stamping a catalog without the grant. No `requiresColumns`: every column it
 * reads exists and none is being dropped. Idempotent: a floor whose current version
 * already grants the entitlement is left alone.
 */
import { and, eq, plans, planVersionEntitlements, planVersionLimits, planVersions } from '@repo/db';
import { buildPublicationContext, validatePublication } from '@repo/service-core';
import { PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT } from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0212-hos-2961-free-tourist-compare',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * Publishes the next version of the tourist floor plan with
 * {@link PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT}. Idempotent: a floor whose current
 * version already grants the comparison entitlement is not republished.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Summary of how many plan versions were published.
 * @throws Error when the plan or its current version is missing, or the publication is invalid.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const { vertical, slug, entitlement, limit } = PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT;

    const [plan] = await ctx.db
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, vertical), eq(plans.slug, slug)))
        .limit(1);
    if (!plan) throw new Error(`Missing plan ${vertical}/${slug}`);

    const [current] = await ctx.db
        .select()
        .from(planVersions)
        .where(and(eq(planVersions.planId, plan.id), eq(planVersions.current, true)))
        .limit(1);
    if (!current) throw new Error(`Missing current version for plan ${vertical}/${slug}`);

    const oldEntitlements = await ctx.db
        .select()
        .from(planVersionEntitlements)
        .where(eq(planVersionEntitlements.planVersionId, current.id));
    if (oldEntitlements.some(({ key }) => key === entitlement.key)) {
        return {
            summary: `HOS-2961: the current ${vertical}/${slug} version already grants ${entitlement.key}; nothing published.`,
            counts: { published: 0 }
        };
    }

    const oldLimits = await ctx.db
        .select()
        .from(planVersionLimits)
        .where(eq(planVersionLimits.planVersionId, current.id));

    const nextEntitlements = [
        ...oldEntitlements.map(({ key, planQuota, trialQuota }) => ({
            key,
            planQuota,
            trialQuota
        })),
        { key: entitlement.key, planQuota: null, trialQuota: null }
    ];
    const nextLimits = [
        ...oldLimits
            .filter(({ key }) => key !== limit.key)
            .map(({ key, value }) => ({ key, value })),
        { key: limit.key, value: limit.value }
    ];

    const content = {
        rank: current.rank,
        sellable: current.sellable,
        trialDays: current.trialDays,
        graceDays: current.graceDays,
        allowsPause: current.allowsPause,
        inheritsTouristVip: current.inheritsTouristVip,
        entitlements: nextEntitlements,
        limits: nextLimits,
        cycles: []
    };
    const publication = await buildPublicationContext({
        client: ctx.db,
        planId: plan.id,
        content
    });
    validatePublication({ context: publication });

    await ctx.db
        .update(planVersions)
        .set({ current: false })
        .where(eq(planVersions.id, current.id));
    const [next] = await ctx.db
        .insert(planVersions)
        .values({
            planId: current.planId,
            vertical: current.vertical,
            rank: current.rank,
            sellable: current.sellable,
            current: true,
            graceDays: current.graceDays,
            trialDays: current.trialDays,
            allowsPause: current.allowsPause,
            inheritsTouristVip: current.inheritsTouristVip,
            // HOS-2196: a republished version keeps the payment methods of the one it replaces.
            paymentMethods: current.paymentMethods
        })
        .returning({ id: planVersions.id });
    if (!next) throw new Error(`Could not publish version for ${vertical}/${slug}`);

    await ctx.db
        .insert(planVersionEntitlements)
        .values(nextEntitlements.map((row) => ({ planVersionId: next.id, ...row })));
    await ctx.db
        .insert(planVersionLimits)
        .values(nextLimits.map((row) => ({ planVersionId: next.id, ...row })));

    logger.info(
        `HOS-2961 published ${vertical}/${slug} with ${entitlement.key} and ${limit.key}=${limit.value}.`
    );

    return {
        summary: `HOS-2961: published the ${vertical}/${slug} version with ${entitlement.key} and ${limit.key}=${limit.value}; free tourists read it at once (no pinning on the floor).`,
        counts: { published: 1 }
    };
}
