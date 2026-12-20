/**
 * Guard used when an agenda save would DELETE events (HOS-2274, spec 6.1).
 *
 * `venue_event_guest_list.event_id` is `ON DELETE RESTRICT`, so deleting an
 * event that has a list needs three steps, in this order, inside the caller's
 * transaction:
 *
 * 1. refuse (409 `EVENT_HAS_ACTIVE_ENTRIES`) when any of those events holds an
 *    active entry (`CONFIRMED` or `CHECKED_IN`) on a date still to come: the
 *    venue must close the list first, which cancels and notifies the guests;
 * 2. otherwise delete the entries and the list of those events (they are all
 *    terminal or in the past: nobody is waiting on them);
 * 3. the caller deletes the event.
 *
 * @module services/venue-guest-list/event-guard
 */
import { type DrizzleClient, venueEventGuestLists, venueGuestListEntries } from '@repo/db';
import {
    getVenueEventZonedNow,
    ServiceErrorCode,
    VenueGuestEntryStatusEnum,
    VenueGuestListErrorReasonEnum
} from '@repo/schemas';
import { and, gte, inArray, isNull, sql } from 'drizzle-orm';
import { ServiceError } from '../../types';

/**
 * Prepares the deletion of events: throws 409 when an active entry blocks it,
 * else removes their guest lists. A no-op when none of them has a list.
 *
 * @param input.tx - The caller's transaction.
 * @param input.eventIds - Ids of the events about to be deleted.
 * @param input.now - Injected clock.
 * @throws {ServiceError} `ALREADY_EXISTS` with reason `EVENT_HAS_ACTIVE_ENTRIES`.
 */
export async function prepareEventsForDeletion(input: {
    readonly tx: DrizzleClient;
    readonly eventIds: readonly string[];
    readonly now: Date;
}): Promise<void> {
    if (input.eventIds.length === 0) return;
    const lists = await input.tx
        .select({ id: venueEventGuestLists.id })
        .from(venueEventGuestLists)
        .where(inArray(venueEventGuestLists.eventId, [...input.eventIds]))
        // Locks the lists, so a sign-up cannot commit between the check and the delete.
        .for('update');
    if (lists.length === 0) return;
    const listIds = lists.map((list) => list.id);
    const today = getVenueEventZonedNow({ now: input.now }).date;
    const [blocking] = await input.tx
        .select({ total: sql<number>`count(*)::int` })
        .from(venueGuestListEntries)
        .where(
            and(
                inArray(venueGuestListEntries.guestListId, listIds),
                inArray(venueGuestListEntries.status, [
                    VenueGuestEntryStatusEnum.CONFIRMED,
                    VenueGuestEntryStatusEnum.CHECKED_IN
                ]),
                gte(venueGuestListEntries.occurrenceDate, today),
                isNull(venueGuestListEntries.deletedAt)
            )
        );
    if ((blocking?.total ?? 0) > 0) {
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'an event with active guest list entries cannot be deleted: close its list first',
            { reason: VenueGuestListErrorReasonEnum.EVENT_HAS_ACTIVE_ENTRIES },
            VenueGuestListErrorReasonEnum.EVENT_HAS_ACTIVE_ENTRIES
        );
    }
    await input.tx
        .delete(venueGuestListEntries)
        .where(inArray(venueGuestListEntries.guestListId, listIds));
    await input.tx.delete(venueEventGuestLists).where(inArray(venueEventGuestLists.id, listIds));
}
