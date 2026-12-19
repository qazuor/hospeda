/**
 * HOS-2943 (owner decisions 09/12 and D8 18/12): featured listings are Premium-only
 * in accommodation, venue and experience. Each listed Pro plan receives a NEW current
 * version copied at runtime from its existing one, minus `featured_listing`. Published
 * versions are immutable (extras 041), so deleting the old entitlement row is not an
 * option. Premium plans, trials, prices and every other plan stay untouched.
 *
 * Every live principal subscription and queued change on an older version is re-anchored
 * immediately, with no `plan_migration` row and no notice. Prices and payment methods are
 * copied, so MercadoPago is not touched. Unlike 0188, a grandfathered price is NOT an
 * acceptable skip here: any live subscription or queued change left on a version that
 * still carries `featured_listing` aborts the migration, so the runner rolls back and
 * writes no ledger row.
 *
 * `contentOnly` is deliberate: fresh databases apply the historical catalog and grants
 * first, then this migration converges them. No `requiresColumns`: all columns read are
 * current and none is removed. The seed has no effective-set cache client; entries expire
 * on their own. This migration does NOT update listing flags: `syncListingFeatured` and
 * the daily `listing-coverage-reconciler` (05:00) clear them once the effective set no
 * longer grants the key, while a visibility add-on keeps its target listing featured.
 */
import {
    and,
    billingOptions,
    eq,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '@repo/db';
import { buildPublicationContext, validatePublication } from '@repo/service-core';
import { PRODUCTION_PLAN_FEATURED_LISTING_REMOVALS } from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import {
    reanchorOlderVersions,
    type SkippedReanchor
} from './helpers/reanchorSubscriptionsToVersion.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0242-hos-2943-featured-listing-premium-only',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

const FEATURED_LISTING = 'featured_listing';

type SkippedForPlan = { readonly slug: string; readonly item: SkippedReanchor };

/**
 * Publishes Pro versions without `featured_listing`, re-anchors older-version rows and
 * refuses any residual live or queued attachment to a version that keeps the key.
 * Idempotent: an already-clean current version is not republished, but stragglers are
 * still swept. The summary reports publication and re-anchor counts.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Publication, moved-subscription and remapped-change counts.
 * @throws Error naming every blocking version and its live and queued counts.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    let publishedVersions = 0;
    let subscriptionsMoved = 0;
    let scheduledChangesRemapped = 0;
    const skipped: SkippedForPlan[] = [];

    for (const { vertical, slug } of PRODUCTION_PLAN_FEATURED_LISTING_REMOVALS) {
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
        if (!current) throw new Error(`Missing current version for plan ${slug}`);

        const oldEntitlements = await ctx.db
            .select()
            .from(planVersionEntitlements)
            .where(eq(planVersionEntitlements.planVersionId, current.id));
        let targetVersionId = current.id;

        if (oldEntitlements.some(({ key }) => key === FEATURED_LISTING)) {
            const [oldLimits, oldOptions] = await Promise.all([
                ctx.db
                    .select()
                    .from(planVersionLimits)
                    .where(eq(planVersionLimits.planVersionId, current.id)),
                ctx.db
                    .select()
                    .from(billingOptions)
                    .where(eq(billingOptions.planVersionId, current.id))
            ]);
            const nextEntitlements = oldEntitlements
                .filter(({ key }) => key !== FEATURED_LISTING)
                .map(({ key, planQuota, trialQuota }) => ({ key, planQuota, trialQuota }));
            const nextLimits = oldLimits.map(({ key, value }) => ({ key, value }));
            const content = {
                rank: current.rank,
                sellable: current.sellable,
                trialDays: current.trialDays,
                graceDays: current.graceDays,
                allowsPause: current.allowsPause,
                inheritsTouristVip: current.inheritsTouristVip,
                entitlements: nextEntitlements,
                limits: nextLimits,
                cycles: oldOptions.map(
                    ({ cycle }) => cycle as 'monthly' | 'quarterly' | 'semiannual' | 'annual'
                )
            };
            const publication = await buildPublicationContext({
                client: ctx.db,
                planId: plan.id,
                content
            });
            validatePublication({ context: publication });
            for (const option of oldOptions) {
                if (option.currency !== 'ARS')
                    throw new Error(`Unexpected currency for ${slug}/${option.cycle}`);
            }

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
                    paymentMethods: current.paymentMethods
                })
                .returning({ id: planVersions.id });
            if (!next) throw new Error(`Could not publish version for ${slug}`);
            targetVersionId = next.id;

            if (nextEntitlements.length > 0)
                await ctx.db.insert(planVersionEntitlements).values(
                    nextEntitlements.map((row) => ({
                        planVersionId: targetVersionId,
                        ...row
                    }))
                );
            if (nextLimits.length > 0)
                await ctx.db
                    .insert(planVersionLimits)
                    .values(nextLimits.map((row) => ({ planVersionId: targetVersionId, ...row })));
            if (current.sellable && oldOptions.length > 0)
                await ctx.db.insert(billingOptions).values(
                    oldOptions.map(({ cycle, amount, currency }) => ({
                        planVersionId: targetVersionId,
                        cycle,
                        amount,
                        currency
                    }))
                );
            publishedVersions += 1;
        }

        const moved = await reanchorOlderVersions({
            db: ctx.db,
            planId: plan.id,
            toVersionId: targetVersionId
        });
        subscriptionsMoved += moved.movedCount;
        scheduledChangesRemapped += moved.remappedScheduledChanges;
        skipped.push(...moved.skipped.map((item) => ({ slug, item })));
        logger.info(
            `HOS-2943 re-anchored ${moved.movedCount} live subscription(s) and remapped ${moved.remappedScheduledChanges} scheduled change(s) for ${slug}; skipped ${moved.skipped.length} incompatible version(s).`
        );
    }

    const blocking: SkippedForPlan[] = [];
    for (const candidate of skipped) {
        if (candidate.item.liveCount === 0 && candidate.item.queuedCount === 0) continue;
        const remainingGrant = await ctx.db
            .select({ key: planVersionEntitlements.key })
            .from(planVersionEntitlements)
            .where(
                and(
                    eq(planVersionEntitlements.planVersionId, candidate.item.versionId),
                    eq(planVersionEntitlements.key, FEATURED_LISTING)
                )
            )
            .limit(1);
        if (remainingGrant.length > 0) blocking.push(candidate);
    }
    if (blocking.length > 0) {
        throw new Error(
            `HOS-2943: subscriptions or queued changes would keep featured_listing: ${blocking
                .map(
                    ({ slug, item }) =>
                        `${slug} version ${item.versionId} (${item.liveCount} live, ${item.queuedCount} queued): ${item.reason}`
                )
                .join('; ')}`
        );
    }

    return {
        summary: `Published ${publishedVersions} Pro version(s) without featured_listing; moved ${subscriptionsMoved} subscription(s) and remapped ${scheduledChangesRemapped} scheduled change(s). Listing flags are cleared by syncListingFeatured / listing-coverage-reconciler, not by this migration.`,
        counts: { publishedVersions, subscriptionsMoved, scheduledChangesRemapped }
    };
}
