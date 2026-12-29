import {
    and,
    desc,
    eq,
    getDb,
    inArray,
    isNotNull,
    isNull,
    LIVE_SUBSCRIPTION_STATUSES,
    plans,
    planVersions,
    sql,
    subscriptions
} from '@repo/db';
import { readUnstoppedChargeVerticals } from './charges-stopped.js';

/** One subscription that already ended, as its owner sees it on Mi suscripción. */
export interface OwnEndedSubscription {
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly endedAt: Date;
    readonly plan: { readonly slug: string; readonly name: string };
    /**
     * Whether the provider confirmed that nothing the owner cancelled in this vertical, add-ons
     * included, can charge again. Unknown counts as `false`.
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
 * live commitment. A row replaced by a plan change is not an ended subscription, and neither is a
 * child of an agreement: its private plan cannot be signed up for again, and the agreement tells
 * its own end. A live child does occupy its vertical.
 *
 * `chargesStopped` follows {@link readUnstoppedChargeVerticals}, the rule of the cancellation act.
 *
 * @param input.userId - The owner; only their own rows are read.
 * @returns At most one row per vertical, most recently ended first.
 */
export async function readOwnEndedSubscriptions(input: {
    readonly userId: string;
}): Promise<readonly OwnEndedSubscription[]> {
    const db = getDb();
    const own = and(eq(subscriptions.userId, input.userId), eq(subscriptions.class, 'PRINCIPAL'));
    const [live, cancelled, unstopped] = await Promise.all([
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
                planName: plans.name
            })
            .from(subscriptions)
            .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(
                and(
                    own,
                    sql`${subscriptions.paymentMethod} IS DISTINCT FROM 'AGREEMENT'`,
                    eq(subscriptions.status, 'CANCELLED'),
                    isNull(subscriptions.succeededById),
                    isNotNull(subscriptions.serviceEndsAt)
                )
            )
            .orderBy(desc(subscriptions.serviceEndsAt), desc(subscriptions.id)),
        readUnstoppedChargeVerticals({ userId: input.userId })
    ]);
    return selectEndedSubscriptions({
        ended: cancelled.flatMap((row) => {
            const { subscriptionId, vertical, endedAt } = row;
            if (!vertical || !endedAt) return [];
            return [
                {
                    subscriptionId,
                    vertical,
                    endedAt,
                    plan: { slug: row.planSlug, name: row.planName },
                    chargesStopped: !unstopped.has(vertical)
                }
            ];
        }),
        occupiedVerticals: live.flatMap(({ vertical }) => (vertical ? [vertical] : []))
    });
}
