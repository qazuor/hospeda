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
    subscriptions
} from '@repo/db';

/** One subscription that already ended, as its owner sees it on Mi suscripción. */
export interface OwnEndedSubscription {
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly endedAt: Date;
    readonly plan: { readonly slug: string; readonly name: string };
}

/**
 * Keeps the last ended subscription of each vertical where the owner has none left. A vertical
 * with a live subscription, or one covered another way, has nothing to restart.
 *
 * @param input.ended - Ended subscriptions, most recent first.
 * @param input.occupiedVerticals - Verticals with a live subscription.
 * @returns At most one row per vertical.
 */
export function selectEndedSubscriptions(input: {
    readonly ended: readonly OwnEndedSubscription[];
    readonly occupiedVerticals: readonly string[];
}): readonly OwnEndedSubscription[] {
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
 * @param input.userId - The owner; only their own rows are read.
 * @returns At most one row per vertical, most recently ended first.
 */
export async function readOwnEndedSubscriptions(input: {
    readonly userId: string;
}): Promise<readonly OwnEndedSubscription[]> {
    const db = getDb();
    const own = and(eq(subscriptions.userId, input.userId), eq(subscriptions.class, 'PRINCIPAL'));
    const [live, cancelled] = await Promise.all([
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
                    eq(subscriptions.status, 'CANCELLED'),
                    isNull(subscriptions.succeededById),
                    isNotNull(subscriptions.serviceEndsAt)
                )
            )
            .orderBy(desc(subscriptions.serviceEndsAt), desc(subscriptions.id))
    ]);
    return selectEndedSubscriptions({
        ended: cancelled.flatMap(({ subscriptionId, vertical, endedAt, planSlug, planName }) =>
            vertical && endedAt
                ? [{ subscriptionId, vertical, endedAt, plan: { slug: planSlug, name: planName } }]
                : []
        ),
        occupiedVerticals: live.flatMap(({ vertical }) => (vertical ? [vertical] : []))
    });
}
