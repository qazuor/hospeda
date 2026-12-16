/**
 * HOS-2730: the AI listing-chat quota of the venue and experience Basic and Pro plans equals
 * accommodation's (owner decision, 2026-11-30): Basic 50 / Pro 250 a month, up from 20 / 100.
 * Premium already carries 1.250 in all three verticals.
 *
 * For each plan in `PRODUCTION_PLAN_AI_CHAT_QUOTA_RAISES` (read from
 * `../catalog/next-version-entitlements`, which the production catalog source re-exports) it
 * publishes a new immutable version that copies the CURRENT one (read at runtime: staging
 * carries hand-published versions), raises the `ai_chat` entitlement quota and the vertical's
 * chat limit, and re-anchors every live subscription (and queued plan change) pinned to ANY
 * older version of that plan. Same price, more quota: no `plan_migration`, no notice. The
 * trial gets 50 by itself, because its limits come from the lowest rank.
 *
 * Published versions are immutable and the baseline (0144) stays frozen for GUARD:G18, so the
 * change is a new version, never an edit; this is the repo's canonical lane for changing a plan
 * value on a live environment (modelled on 0156, HOS-2077). `contentOnly`: a fresh database
 * applies 0144 and 0156 first, then this migration runs for real.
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
import { PRODUCTION_PLAN_AI_CHAT_QUOTA_RAISES } from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import {
    reanchorOlderVersions,
    type SkippedReanchor
} from './helpers/reanchorSubscriptionsToVersion.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0221-hos-2730-ai-chat-quota-venue-experience',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * Publishes the next version of each plan in {@link PRODUCTION_PLAN_AI_CHAT_QUOTA_RAISES} and
 * re-anchors the live subscriptions pinned to its older versions. Idempotent: a plan whose
 * current version already grants the entitlement and the limit at or above the target is not
 * republished, but older-version stragglers are still moved. If ANY live subscription on an
 * older version cannot be re-anchored the migration throws, so the runner rolls the whole
 * transaction back and writes no ledger row; versions with no live subscription are ignored.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Summary of how many plan versions were published.
 * @throws Error naming each blocking version with its live and queued counts.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    let published = 0;
    const skipped: { readonly slug: string; readonly item: SkippedReanchor }[] = [];
    for (const { vertical, slug, entitlement, limit } of PRODUCTION_PLAN_AI_CHAT_QUOTA_RAISES) {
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
        const oldLimits = await ctx.db
            .select()
            .from(planVersionLimits)
            .where(eq(planVersionLimits.planVersionId, current.id));

        const existingGrant = oldEntitlements.find((row) => row.key === entitlement.key);
        const existingLimit = oldLimits.find((row) => row.key === limit.key);
        if (
            existingGrant &&
            (existingGrant.planQuota ?? 0) >= entitlement.planQuota &&
            (existingLimit?.value ?? 0) >= limit.value
        ) {
            const stragglers = await reanchorOlderVersions({
                db: ctx.db,
                planId: plan.id,
                toVersionId: current.id,
                skipPendingPlanMigration: true
            });
            skipped.push(...stragglers.skipped.map((item) => ({ slug, item })));
            continue;
        }
        if (!existingGrant)
            throw new Error(
                `HOS-2730: ${slug} does not grant ${entitlement.key} yet; migration 0156 must run first`
            );

        const oldOptions = await ctx.db
            .select()
            .from(billingOptions)
            .where(eq(billingOptions.planVersionId, current.id));
        const nextEntitlements = oldEntitlements.map(({ key, planQuota, trialQuota }) =>
            key === entitlement.key
                ? {
                      key,
                      planQuota: Math.max(planQuota ?? 0, entitlement.planQuota),
                      trialQuota: Math.max(trialQuota ?? 0, entitlement.trialQuota)
                  }
                : { key, planQuota, trialQuota }
        );
        const nextLimits = [
            ...oldLimits
                .filter(({ key }) => key !== limit.key)
                .map(({ key, value }) => ({ key, value })),
            { key: limit.key, value: Math.max(existingLimit?.value ?? 0, limit.value) }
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
        const next = await ctx.db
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
        const newVersionId = next[0]?.id;
        if (!newVersionId) throw new Error(`Could not publish version for ${slug}`);

        await ctx.db
            .insert(planVersionEntitlements)
            .values(nextEntitlements.map((row) => ({ planVersionId: newVersionId, ...row })));
        await ctx.db
            .insert(planVersionLimits)
            .values(nextLimits.map((row) => ({ planVersionId: newVersionId, ...row })));

        if (current.sellable && oldOptions.length > 0) {
            await ctx.db.insert(billingOptions).values(
                oldOptions.map(({ cycle, amount, currency }) => ({
                    planVersionId: newVersionId,
                    cycle,
                    amount,
                    currency
                }))
            );
        }
        // The seed process has no effective-set cache client; entries expire on
        // their own within 15 minutes (ENTRY_MAX_AGE_MS) and the change is
        // additive, so no user loses a grant meanwhile.
        const moved = await reanchorOlderVersions({
            db: ctx.db,
            planId: plan.id,
            toVersionId: newVersionId,
            skipPendingPlanMigration: true
        });
        skipped.push(...moved.skipped.map((item) => ({ slug, item })));
        logger.info(
            `HOS-2730 re-anchored ${moved.movedCount} live subscription(s) and remapped ${moved.remappedScheduledChanges} scheduled change(s) for ${slug}; skipped ${moved.skipped.length} incompatible version(s).`
        );
        published += 1;
    }

    // Every holder must get the chat and nothing may fail silently: a live subscriber left on
    // a version that cannot be re-anchored aborts the migration (the runner rolls the whole
    // transaction back and writes no ledger row). Versions without live subscribers are ignored.
    const blocking = skipped.filter(({ item }) => item.liveCount > 0);
    if (blocking.length > 0) {
        throw new Error(
            `HOS-2730: cannot re-anchor live subscriptions: ${blocking
                .map(
                    ({ slug, item }) =>
                        `${slug} version ${item.versionId} (${item.liveCount} live, ${item.queuedCount} queued): ${item.reason}`
                )
                .join('; ')}`
        );
    }
    for (const { slug, item } of skipped)
        logger.warn(
            `HOS-2730: ${slug} version ${item.versionId} has ${item.queuedCount} queued change(s) that could not be remapped (no live subscribers): ${item.reason}`
        );

    return {
        summary: `Raised the AI chat quota on ${published} plan(s).`
    };
}
