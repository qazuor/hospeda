import {
    addonInstances,
    and,
    count,
    desc,
    eq,
    getDb,
    inArray,
    isNotNull,
    isNull,
    LIVE_SUBSCRIPTION_STATUSES,
    plans,
    planVersions,
    providerLinks,
    subscriptions
} from '@repo/db';
import { resolveChargesStopped } from './charges-stopped.js';

/** One subscription that already ended, as its owner sees it on Mi suscripción. */
export interface OwnEndedSubscription {
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly endedAt: Date;
    readonly plan: { readonly slug: string; readonly name: string };
    /**
     * Whether the provider confirmed that neither this subscription nor the recurring add-ons of
     * its vertical can charge again. Unknown counts as `false`.
     */
    readonly chargesStopped: boolean;
}

/**
 * Keeps the last ended subscription of each vertical where the owner has none left. A vertical
 * with a live subscription, or one covered another way, has nothing to restart.
 *
 * @param input.ended - Ended subscriptions, most recent first.
 * @param input.occupiedVerticals - Verticals with a live subscription.
 * @returns At most one row per vertical.
 */
export function selectEndedSubscriptions<Row extends { readonly vertical: string }>(input: {
    readonly ended: readonly Row[];
    readonly occupiedVerticals: readonly string[];
}): readonly Row[] {
    const seen = new Set(input.occupiedVerticals);
    return input.ended.filter((row) => {
        if (seen.has(row.vertical)) return false;
        seen.add(row.vertical);
        return true;
    });
}

/**
 * Reads the subscriptions the owner had and no longer has: the last one per vertical without a
 * live commitment. A row replaced by a plan change is not an ended subscription.
 *
 * `chargesStopped` comes from what the provider answered to our own reads
 * (`provider_link.cancelled_seen_at`); this read never calls the provider. The add-ons are
 * grouped by the vertical of their own subscription, because an instance does not name the
 * principal it ended with. One without a provider link had no authorization to cancel, as in the
 * cancellation act.
 *
 * @param input.userId - The owner; only their own rows are read.
 * @returns At most one row per vertical, most recently ended first.
 */
export async function readOwnEndedSubscriptions(input: {
    readonly userId: string;
}): Promise<readonly OwnEndedSubscription[]> {
    const db = getDb();
    const own = and(eq(subscriptions.userId, input.userId), eq(subscriptions.class, 'PRINCIPAL'));
    const [live, cancelled, addonCharges] = await Promise.all([
        db
            .select({ vertical: subscriptions.vertical })
            .from(subscriptions)
            .where(and(own, inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES]))),
        db
            .select({
                subscriptionId: subscriptions.id,
                vertical: subscriptions.vertical,
                endedAt: subscriptions.serviceEndsAt,
                planSlug: plans.slug,
                planName: plans.name,
                paymentMethod: subscriptions.paymentMethod,
                cancelledSeenAt: providerLinks.cancelledSeenAt
            })
            .from(subscriptions)
            .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
            .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(
                and(
                    own,
                    eq(subscriptions.status, 'CANCELLED'),
                    isNull(subscriptions.succeededById),
                    isNotNull(subscriptions.serviceEndsAt)
                )
            )
            .orderBy(desc(subscriptions.serviceEndsAt), desc(subscriptions.id)),
        db
            .select({
                vertical: subscriptions.vertical,
                total: count(),
                confirmed: count(providerLinks.cancelledSeenAt)
            })
            .from(subscriptions)
            .innerJoin(
                addonInstances,
                eq(addonInstances.complementSubscriptionId, subscriptions.id)
            )
            .innerJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
            .where(
                and(
                    eq(subscriptions.userId, input.userId),
                    eq(subscriptions.class, 'COMPLEMENTO'),
                    eq(subscriptions.paymentMethod, 'CARD'),
                    eq(addonInstances.status, 'CANCELLED')
                )
            )
            .groupBy(subscriptions.vertical)
    ]);
    const addonsByVertical = new Map(addonCharges.map((row) => [row.vertical, row]));
    return selectEndedSubscriptions({
        ended: cancelled.flatMap((row) => {
            const { subscriptionId, vertical, endedAt } = row;
            if (!vertical || !endedAt) return [];
            const addons = addonsByVertical.get(vertical);
            return [
                {
                    subscriptionId,
                    vertical,
                    endedAt,
                    plan: { slug: row.planSlug, name: row.planName },
                    chargesStopped: resolveChargesStopped({
                        cardPayer: row.paymentMethod !== 'MANUAL',
                        principalOutcome: row.cancelledSeenAt ? 'ALREADY_CANCELLED' : undefined,
                        addonTargets: addons?.total ?? 0,
                        addonCalls: Array.from(
                            { length: addons?.confirmed ?? 0 },
                            () => 'NOT_NEEDED' as const
                        )
                    })
                }
            ];
        }),
        occupiedVerticals: live.flatMap(({ vertical }) => (vertical ? [vertical] : []))
    });
}
