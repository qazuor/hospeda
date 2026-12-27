/**
 * VenueGuestListService (HOS-2274): the guest list of a nightlife venue event.
 *
 * ## What this module owns
 *
 * - the venue's side (inherited from `VenueGuestListOwnerOps`): configure, read
 *   one date, export CSV, mark an entry, close the list (cancelling and
 *   notifying the active entries);
 * - the tourist's side: register, cancel, list own entries;
 * - the public status of a date (open / full / closes at), with no counts.
 *
 * ## Capacity
 *
 * `register` runs in ONE transaction and starts with `SELECT ... FOR UPDATE` on
 * the list row, so concurrent sign-ups of the same list queue up behind the
 * lock; the sum of the active `party_size` of that date is read AFTER the lock.
 * Capacity counts PEOPLE, per date. Without the lock two simultaneous
 * sign-ups both read the same sum and both pass.
 *
 * ## What it does NOT decide
 *
 * The plan gate (section, entitlement, limit) is the route's `listingAccess`.
 * Registering, cancelling and marking attendance are never plan-gated.
 *
 * ## Errors
 *
 * Business refusals are 409 `ALREADY_EXISTS` with a machine `reason`
 * ({@link VenueGuestListErrorReasonEnum} plus the two reasons local to this
 * module). A venue, event or entry that is not the caller's is a 404 identical
 * to a missing one.
 *
 * @module services/venue-guest-list/service
 */
import {
    getDb,
    venueEventGuestLists,
    venueEvents,
    venueGuestListEntries,
    venues,
    withTransaction
} from '@repo/db';
import {
    PublicationStatusEnum,
    ServiceErrorCode,
    VenueGuestEntryStatusEnum,
    VenueGuestListErrorReasonEnum,
    type VenueGuestListMyEntry,
    type VenueGuestListPublicStatus,
    type VenueGuestListRegisterInput,
    VenueGuestListRegisterInputSchema
} from '@repo/schemas';
import { generateShortId } from '@repo/utils';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import {
    conflict,
    isUniqueViolation,
    notFound,
    toErrorOutput,
    toTiming,
    VENUE_GUEST_LIST_REASON_CANCEL_WINDOW_CLOSED,
    VENUE_GUEST_LIST_REASON_INVALID_TRANSITION
} from './venue-guest-list.base';
import { VenueGuestListOwnerOps } from './venue-guest-list.owner-ops';
import {
    admitOccurrenceDate,
    canGuestCancel,
    closedReason,
    closesAtIso,
    fitsCapacity,
    nextEntryStatus
} from './venue-guest-list.transitions';

/** The guest list service: the venue's side, the tourist's side and the public status. */
export class VenueGuestListService extends VenueGuestListOwnerOps {
    // ------------------------------------------------------------------
    // Tourist side
    // ------------------------------------------------------------------

    /**
     * Signs the actor up to one date of a list. Confirmed on the spot when the
     * list is open and there is room (capacity counts people, per date).
     */
    async register(input: {
        readonly actor: Actor;
        readonly input: VenueGuestListRegisterInput;
    }): Promise<ServiceOutput<VenueGuestListMyEntry>> {
        try {
            const parsed = VenueGuestListRegisterInputSchema.safeParse(input.input);
            if (!parsed.success) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    parsed.error.issues.map((i) => i.message).join('; ')
                );
            }
            const { eventId, date, companions } = parsed.data;
            const now = this.clock();
            const entryId = await withTransaction(async (tx) => {
                // The lock: every sign-up of this list queues here, so the sum
                // below is read after the previous sign-up committed.
                const list = await this.requireList({ eventId, tx, lock: true });
                const [row] = await tx
                    .select({ event: venueEvents, venue: venues })
                    .from(venueEvents)
                    .innerJoin(venues, eq(venueEvents.venueId, venues.id))
                    .where(eq(venueEvents.id, eventId))
                    .limit(1);
                if (
                    !row ||
                    row.venue.deletedAt ||
                    row.venue.publicationStatus !== PublicationStatusEnum.PUBLISHED
                ) {
                    throw notFound('venueEventGuestList');
                }
                const event = toTiming(row.event);
                const admission = admitOccurrenceDate({ event, date, now });
                if (admission !== 'OK') {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `date is not an admitted occurrence (${admission})`
                    );
                }
                const closed = closedReason({
                    isListOpen: list.isOpen,
                    eventIsActive: event.isActive,
                    date,
                    startTime: event.startTime,
                    closesBeforeStartMinutes: list.closesBeforeStartMinutes,
                    now
                });
                if (closed) {
                    throw conflict({
                        reason: VenueGuestListErrorReasonEnum.LIST_CLOSED,
                        message: 'the guest list is closed'
                    });
                }
                if (companions > list.maxCompanions) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'zodError.venue.guestList.companions.range'
                    );
                }
                const [mine] = await tx
                    .select({ id: venueGuestListEntries.id })
                    .from(venueGuestListEntries)
                    .where(
                        and(
                            eq(venueGuestListEntries.guestListId, list.id),
                            eq(venueGuestListEntries.occurrenceDate, date),
                            eq(venueGuestListEntries.userId, input.actor.id),
                            inArray(venueGuestListEntries.status, [
                                VenueGuestEntryStatusEnum.CONFIRMED,
                                VenueGuestEntryStatusEnum.CHECKED_IN
                            ]),
                            isNull(venueGuestListEntries.deletedAt)
                        )
                    )
                    .limit(1);
                if (mine) {
                    throw conflict({
                        reason: VenueGuestListErrorReasonEnum.ALREADY_REGISTERED,
                        message: 'already registered for that date'
                    });
                }
                const [sum] = await tx
                    .select({
                        people: sql<number>`coalesce(sum(${venueGuestListEntries.partySize}), 0)::int`
                    })
                    .from(venueGuestListEntries)
                    .where(
                        and(
                            eq(venueGuestListEntries.guestListId, list.id),
                            eq(venueGuestListEntries.occurrenceDate, date),
                            inArray(venueGuestListEntries.status, [
                                VenueGuestEntryStatusEnum.CONFIRMED,
                                VenueGuestEntryStatusEnum.CHECKED_IN
                            ]),
                            isNull(venueGuestListEntries.deletedAt)
                        )
                    );
                const partySize = 1 + companions;
                if (
                    !fitsCapacity({
                        activePeople: sum?.people ?? 0,
                        partySize,
                        capacity: list.capacity
                    })
                ) {
                    throw conflict({
                        reason: VenueGuestListErrorReasonEnum.LIST_FULL,
                        message: 'the guest list is full'
                    });
                }
                const displayName = await this.readDisplayName({ tx, userId: input.actor.id });
                const [created] = await tx
                    .insert(venueGuestListEntries)
                    .values({
                        guestListId: list.id,
                        occurrenceDate: date,
                        userId: input.actor.id,
                        displayName,
                        partySize,
                        status: VenueGuestEntryStatusEnum.CONFIRMED,
                        shortCode: generateShortId({ length: 8 }),
                        createdById: input.actor.id,
                        updatedById: input.actor.id
                    })
                    .returning({ id: venueGuestListEntries.id });
                return (created as { id: string }).id;
            }).catch((error: unknown) => {
                if (isUniqueViolation(error)) {
                    throw conflict({
                        reason: VenueGuestListErrorReasonEnum.ALREADY_REGISTERED,
                        message: 'already registered for that date'
                    });
                }
                throw error;
            });
            await this.notify({ kind: 'confirmed', entryId });
            const mine = await this.loadMyEntry({ userId: input.actor.id, entryId });
            if (!mine) throw notFound('venueGuestListEntry');
            return { data: mine };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /** The guest cancels their own entry, up to the cutoff before the start. */
    async cancelByGuest(input: {
        readonly actor: Actor;
        readonly entryId: string;
    }): Promise<
        ServiceOutput<{ readonly id: string; readonly status: VenueGuestEntryStatusEnum }>
    > {
        try {
            const now = this.clock();
            const result = await withTransaction(async (tx) => {
                const [found] = await tx
                    .select({
                        entry: venueGuestListEntries,
                        event: venueEvents,
                        list: venueEventGuestLists
                    })
                    .from(venueGuestListEntries)
                    .innerJoin(
                        venueEventGuestLists,
                        eq(venueGuestListEntries.guestListId, venueEventGuestLists.id)
                    )
                    .innerJoin(venueEvents, eq(venueEventGuestLists.eventId, venueEvents.id))
                    .where(
                        and(
                            eq(venueGuestListEntries.id, input.entryId),
                            // Ownership: somebody else's entry is a 404.
                            eq(venueGuestListEntries.userId, input.actor.id),
                            isNull(venueGuestListEntries.deletedAt)
                        )
                    )
                    .limit(1)
                    .for('update', { of: venueGuestListEntries });
                if (!found) throw notFound('venueGuestListEntry');
                const next = nextEntryStatus({
                    status: found.entry.status as VenueGuestEntryStatusEnum,
                    action: 'guest_cancel'
                });
                if (!next) {
                    throw conflict({
                        reason: VENUE_GUEST_LIST_REASON_INVALID_TRANSITION,
                        message: `entry cannot be cancelled from ${found.entry.status}`
                    });
                }
                if (
                    !canGuestCancel({
                        date: found.entry.occurrenceDate,
                        startTime: found.event.startTime,
                        now
                    })
                ) {
                    throw conflict({
                        reason: VENUE_GUEST_LIST_REASON_CANCEL_WINDOW_CLOSED,
                        message: 'the cancellation window is closed'
                    });
                }
                await tx
                    .update(venueGuestListEntries)
                    .set({
                        status: next,
                        cancelledAt: now,
                        updatedAt: now,
                        updatedById: input.actor.id
                    })
                    .where(eq(venueGuestListEntries.id, found.entry.id));
                return { id: found.entry.id, status: next };
            });
            await this.notify({ kind: 'cancelledByGuest', entryId: result.id });
            return { data: result };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /** The actor's own entries, newest date first. */
    async listMine(input: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<{ readonly items: readonly VenueGuestListMyEntry[] }>> {
        try {
            const rows = await this.myEntriesQuery({ userId: input.actor.id });
            return { data: { items: rows } };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    // ------------------------------------------------------------------
    // Public
    // ------------------------------------------------------------------

    /**
     * Public status of one date: open / full / closing instant. NEVER a count.
     * An event that is not the venue's, or a venue that is not published, is a 404;
     * an event without a list is a 404 too, which the public page renders as nothing.
     */
    async publicStatus(input: {
        readonly venueId: string;
        readonly eventId: string;
        readonly date: string;
    }): Promise<ServiceOutput<VenueGuestListPublicStatus>> {
        try {
            const date = this.parseDate(input.date);
            const db = getDb();
            const [row] = await db
                .select({ event: venueEvents, venue: venues })
                .from(venueEvents)
                .innerJoin(venues, eq(venueEvents.venueId, venues.id))
                .where(
                    and(eq(venueEvents.id, input.eventId), eq(venueEvents.venueId, input.venueId))
                )
                .limit(1);
            if (
                !row ||
                row.venue.deletedAt ||
                row.venue.publicationStatus !== PublicationStatusEnum.PUBLISHED
            ) {
                throw notFound('venueEvent');
            }
            const closedStatus: VenueGuestListPublicStatus = {
                open: false,
                full: false,
                closesAt: null,
                maxCompanions: 0
            };
            const [list] = await db
                .select()
                .from(venueEventGuestLists)
                .where(
                    and(
                        eq(venueEventGuestLists.eventId, input.eventId),
                        isNull(venueEventGuestLists.deletedAt)
                    )
                )
                .limit(1);
            // No list is not a closed list: 404, so the public page renders nothing for it.
            if (!list) throw notFound('venueEventGuestList');
            const event = toTiming(row.event);
            const now = this.clock();
            if (admitOccurrenceDate({ event, date, now }) !== 'OK') return { data: closedStatus };
            const closesAt = closesAtIso({
                date,
                startTime: event.startTime,
                closesBeforeStartMinutes: list.closesBeforeStartMinutes
            });
            const closed = closedReason({
                isListOpen: list.isOpen,
                eventIsActive: event.isActive,
                date,
                startTime: event.startTime,
                closesBeforeStartMinutes: list.closesBeforeStartMinutes,
                now
            });
            const [sum] = await db
                .select({
                    people: sql<number>`coalesce(sum(${venueGuestListEntries.partySize}), 0)::int`
                })
                .from(venueGuestListEntries)
                .where(
                    and(
                        eq(venueGuestListEntries.guestListId, list.id),
                        eq(venueGuestListEntries.occurrenceDate, date),
                        inArray(venueGuestListEntries.status, [
                            VenueGuestEntryStatusEnum.CONFIRMED,
                            VenueGuestEntryStatusEnum.CHECKED_IN
                        ]),
                        isNull(venueGuestListEntries.deletedAt)
                    )
                );
            const full = (sum?.people ?? 0) >= list.capacity;
            return {
                data: {
                    open: closed === null && !full,
                    full,
                    closesAt,
                    maxCompanions: list.maxCompanions
                }
            };
        } catch (error) {
            return toErrorOutput(error);
        }
    }
}
