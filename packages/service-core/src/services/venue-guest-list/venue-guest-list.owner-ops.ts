/**
 * Venue side of the guest list (HOS-2274): configure, read one date, export CSV,
 * mark an entry and close the list. Never plan-gated here: the route's
 * `listingAccess` decides what the plan allows.
 *
 * @module services/venue-guest-list/owner-ops
 */
import {
    getDb,
    type SelectVenueEventGuestList,
    venueEventGuestLists,
    venueEvents,
    venueGuestListEntries,
    withTransaction
} from '@repo/db';
import {
    getVenueEventZonedNow,
    ServiceErrorCode,
    VenueGuestEntryStatusEnum,
    type VenueGuestListConfig,
    type VenueGuestListConfigInput,
    VenueGuestListConfigInputSchema,
    type VenueGuestListCsvRow,
    type VenueGuestListMarkAction,
    VenueGuestListMarkActionSchema,
    type VenueGuestListView
} from '@repo/schemas';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import {
    conflict,
    notFound,
    toConfig,
    toErrorOutput,
    VENUE_GUEST_LIST_REASON_INVALID_TRANSITION,
    VENUE_GUEST_LIST_REASON_TOO_EARLY_TO_MARK,
    VenueGuestListBase
} from './venue-guest-list.base';
import { buildGuestListCsv } from './venue-guest-list.csv';
import { nextEntryStatus } from './venue-guest-list.transitions';

/** Owner operations. */
export class VenueGuestListOwnerOps extends VenueGuestListBase {
    // ------------------------------------------------------------------
    // Venue side
    // ------------------------------------------------------------------

    /** Creates or updates the list of an event. The plan gate is the route's. */
    async configure(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly eventId: string;
        readonly config: VenueGuestListConfigInput;
    }): Promise<ServiceOutput<VenueGuestListConfig>> {
        try {
            const parsed = VenueGuestListConfigInputSchema.safeParse(input.config);
            if (!parsed.success) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    parsed.error.issues.map((i) => i.message).join('; ')
                );
            }
            const body = parsed.data;
            await this.requireOwnedVenue(input);
            await this.requireVenueEvent(input);
            const values = {
                isOpen: body.isOpen,
                capacity: body.capacity,
                closesBeforeStartMinutes: body.closesBeforeStartMinutes,
                maxCompanions: body.maxCompanions,
                updatedById: input.actor.id,
                updatedAt: new Date()
            };
            const row = await withTransaction(async (tx) => {
                const [existing] = await tx
                    .select({ id: venueEventGuestLists.id })
                    .from(venueEventGuestLists)
                    .where(eq(venueEventGuestLists.eventId, input.eventId))
                    .limit(1)
                    .for('update');
                if (existing) {
                    const [updated] = await tx
                        .update(venueEventGuestLists)
                        .set({ ...values, deletedAt: null, deletedById: null })
                        .where(eq(venueEventGuestLists.id, existing.id))
                        .returning();
                    return updated as SelectVenueEventGuestList;
                }
                const [created] = await tx
                    .insert(venueEventGuestLists)
                    .values({ eventId: input.eventId, ...values, createdById: input.actor.id })
                    .returning();
                return created as SelectVenueEventGuestList;
            });
            return { data: toConfig(row) };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /** Reads one date of a list: the config, the rows (name, party, state) and the no-show counter. */
    async listForDate(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly eventId: string;
        readonly date: string;
    }): Promise<ServiceOutput<VenueGuestListView>> {
        try {
            const date = this.parseDate(input.date);
            await this.requireOwnedVenue(input);
            await this.requireVenueEvent(input);
            const list = await this.requireList({ eventId: input.eventId });
            const db = getDb();
            const rows = await db
                .select()
                .from(venueGuestListEntries)
                .where(
                    and(
                        eq(venueGuestListEntries.guestListId, list.id),
                        eq(venueGuestListEntries.occurrenceDate, date),
                        isNull(venueGuestListEntries.deletedAt)
                    )
                )
                .orderBy(asc(venueGuestListEntries.createdAt));
            const [counter] = await db
                .select({ total: sql<number>`count(*)::int` })
                .from(venueGuestListEntries)
                .innerJoin(
                    venueEventGuestLists,
                    eq(venueGuestListEntries.guestListId, venueEventGuestLists.id)
                )
                .innerJoin(venueEvents, eq(venueEventGuestLists.eventId, venueEvents.id))
                .where(
                    and(
                        eq(venueEvents.venueId, input.venueId),
                        eq(venueGuestListEntries.status, VenueGuestEntryStatusEnum.NO_SHOW)
                    )
                );
            return {
                data: {
                    config: toConfig(list),
                    date,
                    rows: rows.map((row) => ({
                        id: row.id,
                        displayName: row.displayName,
                        partySize: row.partySize,
                        status: row.status as VenueGuestEntryStatusEnum,
                        shortCode: row.shortCode,
                        registeredAt: row.createdAt,
                        checkedInAt: row.checkedInAt
                    })),
                    noShowCount: counter?.total ?? 0
                }
            };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /** CSV of one date: fixed headers, formula-escaped, UTF-8 BOM, no email or phone. */
    async exportCsv(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly eventId: string;
        readonly date: string;
    }): Promise<ServiceOutput<{ readonly csv: string; readonly filename: string }>> {
        const view = await this.listForDate(input);
        if (view.error) return { error: view.error };
        const rows: VenueGuestListCsvRow[] = view.data.rows.map((row) => ({
            name: row.displayName,
            party_size: row.partySize,
            status: row.status,
            registered_at: row.registeredAt.toISOString()
        }));
        return {
            data: {
                csv: buildGuestListCsv({ rows }),
                filename: `guest-list-${view.data.date}.csv`
            }
        };
    }

    /** The venue marks an entry: check in, no show (by hand only) or cancel. */
    async markByVenue(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly entryId: string;
        readonly action: VenueGuestListMarkAction;
    }): Promise<
        ServiceOutput<{ readonly id: string; readonly status: VenueGuestEntryStatusEnum }>
    > {
        try {
            const action = VenueGuestListMarkActionSchema.parse(input.action);
            await this.requireOwnedVenue(input);
            const result = await withTransaction(async (tx) => {
                const [found] = await tx
                    .select({ entry: venueGuestListEntries })
                    .from(venueGuestListEntries)
                    .innerJoin(
                        venueEventGuestLists,
                        eq(venueGuestListEntries.guestListId, venueEventGuestLists.id)
                    )
                    .innerJoin(venueEvents, eq(venueEventGuestLists.eventId, venueEvents.id))
                    .where(
                        and(
                            eq(venueGuestListEntries.id, input.entryId),
                            eq(venueEvents.venueId, input.venueId),
                            isNull(venueGuestListEntries.deletedAt)
                        )
                    )
                    .limit(1)
                    .for('update', { of: venueGuestListEntries });
                if (!found) throw notFound('venueGuestListEntry');
                const next = nextEntryStatus({
                    status: found.entry.status as VenueGuestEntryStatusEnum,
                    action
                });
                if (!next) {
                    throw conflict({
                        reason: VENUE_GUEST_LIST_REASON_INVALID_TRANSITION,
                        message: `entry cannot go from ${found.entry.status} with ${action}`
                    });
                }
                const now = this.clock();
                // Attendance is only marked from the event day on (Argentina time).
                if (
                    action === 'check_in' &&
                    found.entry.occurrenceDate > getVenueEventZonedNow({ now }).date
                ) {
                    throw conflict({
                        reason: VENUE_GUEST_LIST_REASON_TOO_EARLY_TO_MARK,
                        message: 'attendance cannot be marked before the event day'
                    });
                }
                await tx
                    .update(venueGuestListEntries)
                    .set({
                        status: next,
                        updatedAt: now,
                        updatedById: input.actor.id,
                        ...(next === VenueGuestEntryStatusEnum.CHECKED_IN
                            ? { checkedInAt: now }
                            : {}),
                        ...(next === VenueGuestEntryStatusEnum.CANCELLED_BY_VENUE
                            ? { cancelledAt: now }
                            : {})
                    })
                    .where(eq(venueGuestListEntries.id, found.entry.id));
                return { id: found.entry.id, status: next };
            });
            if (result.status === VenueGuestEntryStatusEnum.CANCELLED_BY_VENUE) {
                await this.notify({ kind: 'cancelledByVenue', entryId: result.id });
            }
            return { data: result };
        } catch (error) {
            return toErrorOutput(error);
        }
    }

    /**
     * Closes the list and cancels, in one transaction, every active entry of a
     * date still to come. Their guests are emailed after the commit.
     */
    async closeList(input: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly eventId: string;
    }): Promise<ServiceOutput<{ readonly cancelled: number }>> {
        try {
            await this.requireOwnedVenue(input);
            await this.requireVenueEvent(input);
            const cancelledIds = await withTransaction(async (tx) => {
                const list = await this.requireList({ eventId: input.eventId, tx, lock: true });
                const now = this.clock();
                await tx
                    .update(venueEventGuestLists)
                    .set({ isOpen: false, updatedAt: now, updatedById: input.actor.id })
                    .where(eq(venueEventGuestLists.id, list.id));
                const cancelled = await tx
                    .update(venueGuestListEntries)
                    .set({
                        status: VenueGuestEntryStatusEnum.CANCELLED_BY_VENUE,
                        cancelledAt: now,
                        updatedAt: now,
                        updatedById: input.actor.id
                    })
                    .where(
                        and(
                            eq(venueGuestListEntries.guestListId, list.id),
                            inArray(venueGuestListEntries.status, [
                                VenueGuestEntryStatusEnum.CONFIRMED,
                                VenueGuestEntryStatusEnum.CHECKED_IN
                            ]),
                            isNull(venueGuestListEntries.deletedAt)
                        )
                    )
                    .returning({
                        id: venueGuestListEntries.id,
                        date: venueGuestListEntries.occurrenceDate
                    });
                return cancelled;
            });
            const today = getVenueEventZonedNow({ now: this.clock() }).date;
            for (const { id, date } of cancelledIds) {
                // Past dates are closed silently: nobody is waiting for that night.
                if (date >= today) await this.notify({ kind: 'cancelledByVenue', entryId: id });
            }
            return { data: { cancelled: cancelledIds.length } };
        } catch (error) {
            return toErrorOutput(error);
        }
    }
}
