import {
    addonInstances,
    addonProducts,
    and,
    eq,
    getDb,
    inArray,
    isNotNull,
    LIVE_SUBSCRIPTION_STATUSES,
    sql,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    applyA5,
    type CancelledAddon,
    cancelAddonComplementsAtProvider,
    emitAddonCoverageRemoved
} from './addon-instance-a5.js';
import { findAddonsWithoutPlan } from './addons-without-plan.js';
import type { CancelPacksOnTrialLapsePorts } from './cancel-packs-on-trial-lapse.service.js';

const logger = createLogger('cancel-addons-after-closed-checkout');

/** How far back a closed plan checkout is still examined for addons left alive. */
export const CLOSED_CHECKOUT_ADDONS_LOOKBACK_DAYS = 30;

/** What one pass over the closed plan checkouts did. */
export interface ClosedCheckoutAddonsSummary {
    /** `(owner, vertical)` pairs examined. */
    readonly examined: number;
    /** Addons cancelled by A5. */
    readonly cancelled: number;
    /** Pairs or addons whose own act failed and rolled back alone; the next pass retries them. */
    readonly failed: number;
    /** Provider cancellations that did not go through (the reconciliation sweep retries those). */
    readonly providerFailures: number;
}

/**
 * `(owner, vertical)` pairs whose plan checkout ended without a plan inside the lookback and
 * whose owner still has a live addon compatible with that vertical and no live plan there.
 * `updated_at` dates the ending: nothing writes a closed row afterwards in normal operation, and
 * a later write only makes the pair be examined again.
 */
async function findClosedCheckoutsWithLiveAddons(input: {
    readonly now: Date;
    readonly limit: number;
}): Promise<readonly { readonly userId: string | null; readonly vertical: string | null }[]> {
    const since = new Date(input.now.getTime() - CLOSED_CHECKOUT_ADDONS_LOOKBACK_DAYS * 86_400_000);
    const liveStatuses = sql.join(
        LIVE_SUBSCRIPTION_STATUSES.map((status) => sql`${status}`),
        sql`, `
    );
    return getDb()
        .select({ userId: subscriptions.userId, vertical: subscriptions.vertical })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, ['ABANDONED', 'CHARGE_DECLINED']),
                isNotNull(subscriptions.userId),
                isNotNull(subscriptions.vertical),
                sql`${subscriptions.updatedAt} >= ${since}`,
                sql`exists (select 1 from ${addonInstances} inner join ${addonProducts} on ${addonProducts.id} = ${addonInstances.productId} where ${addonInstances.ownerId} = ${subscriptions.userId} and ${addonInstances.status} in ('PENDING_AUTHORIZATION', 'ACTIVE') and ${subscriptions.vertical} = any(${addonProducts.compatibleVerticals}))`,
                sql`not exists (select 1 from ${subscriptions} as live where live.user_id = ${subscriptions.userId} and live.vertical = ${subscriptions.vertical} and live.class = 'PRINCIPAL' and live.status in (${liveStatuses}))`
            )
        )
        .groupBy(subscriptions.userId, subscriptions.vertical)
        .orderBy(sql`max(${subscriptions.updatedAt}) desc`)
        .limit(input.limit);
}

/**
 * HOS-4523: an addon is kept while its owner has a plan checkout open. When that checkout ends
 * without a plan (abandoned, expired or declined), nothing else examined the addon and it kept
 * charging with no plan. This pass cancels it through the existing flow (A5, clause `ORPHANED`:
 * no refund, no further charge, the provider authorization cancelled after the commit).
 *
 * It reads what is live NOW instead of hooking each transition that closes a checkout, so every
 * present and future one is covered, a crash is retried, and a checkout reopened before the pass
 * keeps the addon. Kept too while a running trial, another plan or a live grant holds it. Beyond
 * the lookback the reconciliation sweep's `ADDON_SIN_APAGAR` mark is the last net.
 *
 * @param limit - Most `(owner, vertical)` pairs examined, most recent ending first
 * @param ports - A5 ports, provider ports and coverage notices
 * @returns The totals of the pass
 */
export async function cancelAddonsAfterClosedCheckouts(
    limit: number,
    ports: CancelPacksOnTrialLapsePorts
): Promise<ClosedCheckoutAddonsSummary> {
    const now = ports.clock.now();
    const pairs = await findClosedCheckoutsWithLiveAddons({ now, limit });
    if (pairs.length === limit)
        logger.warn({ limit }, 'The pass filled its batch; some pairs wait for the next run');
    let cancelled = 0;
    let failed = 0;
    let providerFailures = 0;
    for (const { userId, vertical } of pairs) {
        if (!userId || !vertical) continue;
        const done: CancelledAddon[] = [];
        try {
            const ids = await findAddonsWithoutPlan(
                { tx: getDb(), ownerId: userId, verticals: [vertical] },
                ports.orphanhood
            );
            for (const instanceId of ids) {
                try {
                    const addon = await getDb().transaction(async (tx) => {
                        // Re-read inside the act: a plan or a checkout may have started meanwhile.
                        const still = await findAddonsWithoutPlan(
                            { tx, ownerId: userId, verticals: [vertical] },
                            ports.orphanhood
                        );
                        if (!still.includes(instanceId)) return null;
                        const result = await applyA5(
                            {
                                tx,
                                instanceId,
                                clause: 'ORPHANED',
                                now,
                                s21Cause: 'OTHER_CAUSE'
                            },
                            ports.orphanhood
                        );
                        return result.outcome === 'CANCELLED' ? result.addon : null;
                    });
                    if (addon) done.push(addon);
                } catch (error) {
                    failed++;
                    logger.error(
                        { instanceId, error: error instanceof Error ? error.message : error },
                        'An addon left without a plan could not be cancelled; the next pass retries it'
                    );
                }
            }
            if (done.length === 0) continue;
            cancelled += done.length;
            await emitAddonCoverageRemoved({
                cancelled: done,
                coverageNotices: ports.coverageNotices,
                end: {
                    path: 'ORPHANED',
                    actorKind: 'SYSTEM',
                    billingFacts: ports.billingFacts,
                    listing: ports.orphanhood.listing
                },
                beforeFacts: async () => {
                    const { results } = await cancelAddonComplementsAtProvider(
                        { cancelled: done },
                        ports
                    );
                    providerFailures += results.filter(
                        (result) => result.cancelCall === 'FAILED'
                    ).length;
                }
            });
            logger.info(
                { userId, vertical, cancelled: done.length },
                'Addons cancelled because the plan checkout ended without a plan'
            );
        } catch (error) {
            failed++;
            logger.error(
                { userId, vertical, error: error instanceof Error ? error.message : error },
                'The addons of a closed plan checkout could not be examined'
            );
        }
    }
    return { examined: pairs.length, cancelled, failed, providerFailures };
}
