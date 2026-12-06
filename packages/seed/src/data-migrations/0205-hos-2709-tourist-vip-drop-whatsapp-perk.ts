/**
 * HOS-2709 (owner decision, 2026-11-29): the WhatsApp number of a listing is read by
 * any signed-in account, so it is no longer a Tourist VIP perk. The two legacy
 * entitlement keys (`can_contact_whatsapp_display`, `can_contact_whatsapp_direct`)
 * come off the marketed Tourist VIP version.
 *
 * For each plan in `PRODUCTION_PLAN_NEXT_VERSION_WHATSAPP_PERK_REMOVALS` it publishes a
 * new immutable version that copies the CURRENT one, read at runtime (staging carries
 * hand-published versions and prod differs, so no content is hardcoded), minus the keys
 * in `TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS`. Limits, cycles, prices, payment
 * methods and every other entitlement are copied unchanged. The definitions of the keys
 * stay in the catalog: historic versions and live subscriptions still reference them.
 *
 * Live subscriptions stay pinned to the version they bought. Nothing they receive
 * shrinks (no reader consults those rows any more, so the leftover rows are inert) and
 * the re-anchor helper deliberately refuses to drop keys on the tourist vertical, where
 * most of the keys ARE the product. They reach the clean version on their next plan
 * migration. The migration reports how many live subscriptions remain on older
 * versions.
 *
 * Modelled on 0188 (HOS-2398). `contentOnly` is deliberate: a fresh database applies
 * 0144 first, then this migration runs for real instead of baseline-stamping a catalog
 * that still carries the perk. No `requiresColumns`: every column it reads exists and
 * none is being dropped. Idempotent: a plan whose current version carries none of the
 * keys is left alone.
 */
import {
    and,
    billingOptions,
    eq,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    subscriptions
} from '@repo/db';
import { buildPublicationContext, validatePublication } from '@repo/service-core';
import {
    PRODUCTION_PLAN_NEXT_VERSION_WHATSAPP_PERK_REMOVALS,
    TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS
} from '../catalog/next-version-entitlements.js';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration; `contentOnly` so fresh databases run it for real. */
export const meta = {
    name: '0205-hos-2709-tourist-vip-drop-whatsapp-perk',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

const RETIRED_KEYS: ReadonlySet<string> = new Set(TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS);

/**
 * Publishes the next version of each plan in
 * {@link PRODUCTION_PLAN_NEXT_VERSION_WHATSAPP_PERK_REMOVALS} without the retired WhatsApp
 * keys. Idempotent: a plan whose current version already lacks them is not republished.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns Summary of how many plan versions were published.
 * @throws Error when a plan or its current version is missing, or a publication is invalid.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    let published = 0;
    let pinnedToOlder = 0;
    for (const { vertical, slug } of PRODUCTION_PLAN_NEXT_VERSION_WHATSAPP_PERK_REMOVALS) {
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
        if (!oldEntitlements.some(({ key }) => RETIRED_KEYS.has(key))) continue;

        const oldLimits = await ctx.db
            .select()
            .from(planVersionLimits)
            .where(eq(planVersionLimits.planVersionId, current.id));
        const oldOptions = await ctx.db
            .select()
            .from(billingOptions)
            .where(eq(billingOptions.planVersionId, current.id));
        for (const option of oldOptions) {
            if (option.currency !== 'ARS')
                throw new Error(`Unexpected currency for ${slug}/${option.cycle}`);
        }

        const nextEntitlements = oldEntitlements
            .filter(({ key }) => !RETIRED_KEYS.has(key))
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
        if (!next) throw new Error(`Could not publish version for ${slug}`);

        if (nextEntitlements.length > 0)
            await ctx.db
                .insert(planVersionEntitlements)
                .values(nextEntitlements.map((row) => ({ planVersionId: next.id, ...row })));
        if (nextLimits.length > 0)
            await ctx.db
                .insert(planVersionLimits)
                .values(nextLimits.map((row) => ({ planVersionId: next.id, ...row })));
        if (current.sellable && oldOptions.length > 0) {
            await ctx.db.insert(billingOptions).values(
                oldOptions.map(({ cycle, amount, currency }) => ({
                    planVersionId: next.id,
                    cycle,
                    amount,
                    currency
                }))
            );
        }
        published += 1;

        const live = await ctx.db
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .innerJoin(planVersions, eq(subscriptions.planVersionId, planVersions.id))
            .where(
                and(
                    eq(planVersions.planId, plan.id),
                    inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
                )
            );
        pinnedToOlder += live.length;
        logger.info(
            `HOS-2709 published ${slug} without the WhatsApp perk; ${live.length} live subscription(s) stay pinned to their version.`
        );
    }

    return {
        summary: `Published the Tourist VIP version without the WhatsApp perk on ${published} plan(s); ${pinnedToOlder} live subscription(s) remain on their pinned version.`,
        counts: { published, pinnedToOlder }
    };
}
