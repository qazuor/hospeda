import {
    and,
    type DrizzleClient,
    eq,
    gte,
    integrationEvents,
    integrationFacts,
    isNotNull,
    lt,
    sql
} from '@repo/db';
import { min } from 'drizzle-orm';
import { INTEGRATION_EVENT_RETENTION_DAYS } from '../../integration/delete-expired-integration-events.js';

const DAY_MS = 86_400_000;

/** Why a month has no movement to show. */
export type MovementGap =
    /** Part of the month is older than what is kept. */
    | 'BEYOND_RETENTION'
    /** The month started before changes were being recorded. */
    | 'BEFORE_LIVE_CAPTURE'
    /** A change could not be translated, and waits for someone to requeue it. */
    | 'FAILED_FACTS'
    /** A change is recorded but not translated yet: the relay runs every minute. */
    | 'PENDING_FACTS'
    /** An event of the month was set aside, or does not fit its contract. */
    | 'INVALID_EVENTS';

/** The live events about subscriptions. Imported ones carry the date of the import. */
export const liveSubscriptionEvent = () =>
    and(
        eq(integrationEvents.historical, false),
        sql`${integrationEvents.type} LIKE 'subscription.%'`
    );

/**
 * HOS-3733 (M8): whether the recorded changes cover a whole month. A month that is not covered has
 * no numbers, never zeros.
 *
 * Read it in the same snapshot as the counts: the relay deletes a fact and writes its event in one
 * transaction, so two reads apart could miss the change in both places.
 *
 * @param input.monthStart - First instant of the month.
 * @param input.end - Exclusive end: the next month, or now for the current one.
 * @returns What is missing, or null when nothing is.
 */
export async function readMovementGap(input: {
    readonly monthStart: Date;
    readonly end: Date;
    readonly now: Date;
    readonly db: DrizzleClient;
}): Promise<MovementGap | null> {
    const { monthStart, end, now, db } = input;
    if (monthStart.getTime() < now.getTime() - INTEGRATION_EVENT_RETENTION_DAYS * DAY_MS)
        return 'BEYOND_RETENTION';

    const [live] = await db
        .select({ first: min(integrationEvents.occurredAt) })
        .from(integrationEvents)
        .where(liveSubscriptionEvent());
    if (!live?.first || live.first >= monthStart) return 'BEFORE_LIVE_CAPTURE';

    const [facts] = await db
        .select({
            total: sql<number>`count(*)::int`,
            failed: sql<number>`count(${integrationFacts.failedAt})::int`
        })
        .from(integrationFacts)
        .where(
            and(
                eq(integrationFacts.tableName, 'subscription'),
                lt(integrationFacts.capturedAt, end)
            )
        );
    if (facts?.failed) return 'FAILED_FACTS';
    if (facts?.total) return 'PENDING_FACTS';

    const [quarantined] = await db
        .select({ id: integrationEvents.id })
        .from(integrationEvents)
        .where(
            and(
                liveSubscriptionEvent(),
                isNotNull(integrationEvents.quarantinedAt),
                gte(integrationEvents.occurredAt, monthStart),
                lt(integrationEvents.occurredAt, end)
            )
        )
        .limit(1);
    return quarantined ? 'INVALID_EVENTS' : null;
}
