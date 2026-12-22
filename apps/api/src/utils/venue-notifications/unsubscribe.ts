/**
 * The write behind the one-click unsubscribe link of the venue notices
 * (HOS-2267 6.5): soft-delete one `venue_event_subscription` or `venue_follow`.
 *
 * Idempotent: an unknown or already-deleted row changes nothing. The row's own
 * user is stamped as `deleted_by_id`, because the link carries no session and the
 * person who clicked it is the owner of the row.
 *
 * @module utils/venue-notifications/unsubscribe
 */
import { getDb, venueEventSubscriptions, venueEvents, venueFollows } from '@repo/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { VenueNotificationTokenKind } from './unsubscribe-token';

/** Outcome of {@link applyVenueNotificationUnsubscribe}. */
export type VenueNotificationUnsubscribeOutcome = 'unsubscribed' | 'already_unsubscribed';

/**
 * Soft-deletes the subscription or follow named by a verified token.
 *
 * @param input.id - `venue_event_subscription.id` or `venue_follow.id`, per `kind`
 * @param input.kind - which table the id belongs to
 * @param input.now - clock injection for tests
 * @returns `unsubscribed` when a live row was closed, otherwise `already_unsubscribed`
 *   (the row is already closed or does not exist: both end in the same page)
 */
export async function applyVenueNotificationUnsubscribe({
    id,
    kind,
    now = new Date()
}: {
    readonly id: string;
    readonly kind: VenueNotificationTokenKind;
    readonly now?: Date;
}): Promise<VenueNotificationUnsubscribeOutcome> {
    const db = getDb();
    const table = kind === 'venue_event' ? venueEventSubscriptions : venueFollows;
    const [row] = await db
        .select({ userId: table.userId, deletedAt: table.deletedAt })
        .from(table)
        .where(eq(table.id, id))
        .limit(1);
    if (!row || row.deletedAt) return 'already_unsubscribed';
    const closed = await db
        .update(table)
        .set({ deletedAt: now, deletedById: row.userId, updatedAt: now })
        .where(and(eq(table.id, id), isNull(table.deletedAt)))
        .returning({ id: table.id });
    return closed.length > 0 ? 'unsubscribed' : 'already_unsubscribed';
}

/** What a verified token unsubscribes, as the web pages describe it (HOS-3196). */
export interface VenueNotificationSubject {
    /** `venue_event` for one event reminder, `venue_follow` for the follow of a venue. */
    readonly kind: VenueNotificationTokenKind;
    /** Title of the event for a `venue_event` token, `null` for a follow or a missing event. */
    readonly eventTitle: string | null;
}

/**
 * Reads what a verified token refers to, so the unsubscribe pages can name the event instead
 * of a generic notice. Read-only. `venue_events` has no soft delete (a deleted event is hard-deleted and takes its
 * subscriptions with it by cascade), so the inner join finds no row for a deleted event and the
 * title is `null`. It works on an already closed subscription too (the
 * confirmation page still names it).
 *
 * @param input.id - `venue_event_subscription.id` or `venue_follow.id`, per `kind`
 * @param input.kind - which table the id belongs to
 * @returns The kind and, for an event reminder, the event title
 */
export async function readVenueNotificationSubject({
    id,
    kind
}: {
    readonly id: string;
    readonly kind: VenueNotificationTokenKind;
}): Promise<VenueNotificationSubject> {
    if (kind !== 'venue_event') return { kind, eventTitle: null };
    const [row] = await getDb()
        .select({ title: venueEvents.title })
        .from(venueEventSubscriptions)
        .innerJoin(venueEvents, eq(venueEvents.id, venueEventSubscriptions.venueEventId))
        .where(eq(venueEventSubscriptions.id, id))
        .limit(1);
    return { kind, eventTitle: row?.title ?? null };
}
