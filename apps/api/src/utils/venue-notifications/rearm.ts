/**
 * The write behind «Avisame para la próxima fecha» (HOS-2267 OQ-6, owner decision of
 * 20/12/2026): the suspension mail of a weekly event carries a signed link that, once the
 * person confirms on the web page, re-arms their subscription for the NEXT date of the event
 * (`reminded_at = NULL`, new `remind_for_date`).
 *
 * "No answer is no" needs no code here: the reminder job already closes a subscription whose
 * suspended date passed without a reminder, and the listing button goes back to «Avisame».
 *
 * The decision ({@link decideRearmDate}) is pure; {@link applyVenueEventRearm} reads and writes.
 *
 * @module utils/venue-notifications/rearm
 */
import { getDb, venueEventSubscriptions, venueEvents } from '@repo/db';
import { computeNextOccurrence, getLocalDateString } from '@repo/utils';
import { and, eq, isNull } from 'drizzle-orm';

/** The stored fields of an event the re-arm decision reads. */
export interface RearmEventFacts {
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
    readonly startTime: string;
    readonly suspendedForDate: string | null;
    readonly isActive: boolean;
}

/**
 * The date a re-armed subscription is reminded for: the first occurrence from `now` that is
 * not the suspended one.
 *
 * @param input.event - Stored facts of the event.
 * @param input.now - Reference instant.
 * @returns `YYYY-MM-DD`, or `null` when the event is parked or has no upcoming date.
 */
export function decideRearmDate(input: {
    readonly event: RearmEventFacts;
    readonly now: Date;
}): string | null {
    const { event, now } = input;
    if (!event.isActive) return null;
    const today = getLocalDateString({ instant: now });
    const suspended =
        event.suspendedForDate !== null && event.suspendedForDate >= today
            ? event.suspendedForDate
            : null;
    let next = computeNextOccurrence({ ...event, from: now });
    if (next !== null && next.date === suspended) {
        next = computeNextOccurrence({ ...event, from: next.startsAt });
    }
    return next === null ? null : next.date;
}

/** Outcome of {@link applyVenueEventRearm}. */
export type VenueEventRearmOutcome =
    | { readonly status: 'rearmed'; readonly remindForDate: string }
    | { readonly status: 'already_rearmed'; readonly remindForDate: string }
    | { readonly status: 'unavailable' };

/**
 * Re-arms the subscription named by a verified token for the next date of its event.
 *
 * A subscription already closed (consumed after the suspended date, or unsubscribed) is
 * restored: the person just asked for it explicitly. When they already hold another live
 * subscription to the same event, THAT one is re-armed instead (one live row per pair).
 *
 * @param input.subscriptionId - `venue_event_subscription.id` from the token.
 * @param input.now - Clock injection for tests.
 * @returns what happened; `unavailable` covers a missing row, a missing or parked event and
 *   an event with no upcoming date, and writes nothing.
 */
export async function applyVenueEventRearm({
    subscriptionId,
    now = new Date()
}: {
    readonly subscriptionId: string;
    readonly now?: Date;
}): Promise<VenueEventRearmOutcome> {
    const db = getDb();
    const [subscription] = await db
        .select({
            userId: venueEventSubscriptions.userId,
            venueEventId: venueEventSubscriptions.venueEventId,
            deletedAt: venueEventSubscriptions.deletedAt,
            remindForDate: venueEventSubscriptions.remindForDate,
            remindedAt: venueEventSubscriptions.remindedAt
        })
        .from(venueEventSubscriptions)
        .where(eq(venueEventSubscriptions.id, subscriptionId))
        .limit(1);
    if (!subscription) return { status: 'unavailable' };

    const [event] = await db
        .select({
            recurrence: venueEvents.recurrence,
            date: venueEvents.date,
            weekday: venueEvents.weekday,
            startTime: venueEvents.startTime,
            suspendedForDate: venueEvents.suspendedForDate,
            isActive: venueEvents.isActive
        })
        .from(venueEvents)
        .where(eq(venueEvents.id, subscription.venueEventId))
        .limit(1);
    if (!event) return { status: 'unavailable' };
    const remindForDate = decideRearmDate({ event, now });
    if (remindForDate === null) return { status: 'unavailable' };

    let targetId = subscriptionId;
    let current = subscription;
    if (subscription.deletedAt !== null) {
        const [sibling] = await db
            .select({
                id: venueEventSubscriptions.id,
                userId: venueEventSubscriptions.userId,
                venueEventId: venueEventSubscriptions.venueEventId,
                deletedAt: venueEventSubscriptions.deletedAt,
                remindForDate: venueEventSubscriptions.remindForDate,
                remindedAt: venueEventSubscriptions.remindedAt
            })
            .from(venueEventSubscriptions)
            .where(
                and(
                    eq(venueEventSubscriptions.userId, subscription.userId),
                    eq(venueEventSubscriptions.venueEventId, subscription.venueEventId),
                    isNull(venueEventSubscriptions.deletedAt)
                )
            )
            .limit(1);
        if (sibling) {
            targetId = sibling.id;
            current = sibling;
        }
    }
    if (
        current.deletedAt === null &&
        current.remindedAt === null &&
        current.remindForDate === remindForDate
    ) {
        return { status: 'already_rearmed', remindForDate };
    }
    await db
        .update(venueEventSubscriptions)
        .set({
            remindForDate,
            remindedAt: null,
            deletedAt: null,
            deletedById: null,
            updatedAt: now
        })
        .where(eq(venueEventSubscriptions.id, targetId));
    return { status: 'rearmed', remindForDate };
}
