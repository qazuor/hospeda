import type {
    VenueReservation,
    VenueReservationSetting,
    VenueReservationStatusEnum
} from '@repo/schemas';
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { venueReservations } from '../../schemas/venue/venue_reservation.dbschema.ts';
import { venueReservationMembers } from '../../schemas/venue/venue_reservation_member.dbschema.ts';
import { venueReservationSettings } from '../../schemas/venue/venue_reservation_setting.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The statuses that hold people against a night (see `VENUE_RESERVATION_CAPACITY_HOLDING_STATUSES`). */
const HOLDING_STATUSES = ['REQUESTED', 'CONFIRMED', 'CHECKED_IN'] as const;

/**
 * VenueReservationModel — DB access for `venue_reservation` (HOS-2275).
 *
 * Standard CRUD comes from {@link BaseModelImpl}. On top of it this model owns
 * the queries whose correctness IS the feature, so they cannot be re-derived
 * slightly differently by a caller:
 *
 * - {@link VenueReservationModel.lockSetting} and
 *   {@link VenueReservationModel.sumHeldPeople}: the capacity lock and the
 *   night's headcount. They are used together, in ONE transaction.
 * - {@link VenueReservationModel.transition}: a conditional
 *   `UPDATE ... WHERE status IN (...)` whose affected-row count resolves the
 *   race between a venue's action and the expiry cron.
 * - {@link VenueReservationModel.expireOverdue} and
 *   {@link VenueReservationModel.anonymizeOverdue}: the two idempotent sweeps.
 * - {@link VenueReservationModel.lockReservationRow} and
 *   {@link VenueReservationModel.findByInviteToken}: the group join (HOS-2277).
 */
export class VenueReservationModel extends BaseModelImpl<VenueReservation> {
    protected table = venueReservations;
    public entityName = 'venueReservations';

    protected getTableName(): string {
        return 'venueReservations';
    }

    /**
     * Locks the venue's setting row (`SELECT ... FOR UPDATE`) and returns it.
     *
     * Concurrent requests for the same venue queue here, so the sum read right
     * after is never stale. MUST run inside a transaction: outside one the lock
     * is released at once and protects nothing.
     *
     * @param params.venueId - The venue.
     * @param params.tx - The transaction client.
     * @returns The setting row, or `null` when the venue has none.
     */
    async lockSetting({
        venueId,
        tx
    }: {
        readonly venueId: string;
        readonly tx: DrizzleClient;
    }): Promise<VenueReservationSetting | null> {
        const rows = await tx
            .select()
            .from(venueReservationSettings)
            .where(
                and(
                    eq(venueReservationSettings.venueId, venueId),
                    isNull(venueReservationSettings.deletedAt)
                )
            )
            .limit(1)
            .for('update');
        return (rows[0] as VenueReservationSetting | undefined) ?? null;
    }

    /**
     * Sums the people held by a venue on a service date: the `party_size` of
     * its `REQUESTED`, `CONFIRMED` and `CHECKED_IN` reservations.
     *
     * @param params.venueId - The venue.
     * @param params.reservationDate - Service date, `YYYY-MM-DD`.
     * @param params.tx - Optional transaction client.
     * @returns The headcount (0 when nothing is held).
     */
    async sumHeldPeople({
        venueId,
        reservationDate,
        tx
    }: {
        readonly venueId: string;
        readonly reservationDate: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const rows = await this.getClient(tx)
            .select({ total: sql<string | null>`COALESCE(SUM(${venueReservations.partySize}), 0)` })
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.venueId, venueId),
                    eq(venueReservations.reservationDate, reservationDate),
                    inArray(venueReservations.status, [...HOLDING_STATUSES]),
                    isNull(venueReservations.deletedAt)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }

    /**
     * Finds the live reservation a guest already holds for the same venue, date
     * and time: the row the partial unique index `venue_reservation_active_slot_uniq`
     * would collide with. Reading it first lets the service answer the double
     * click with a named reason instead of a constraint violation (which would
     * abort the transaction).
     *
     * @param params.userId - The guest.
     * @param params.venueId - The venue.
     * @param params.reservationDate - Service date, `YYYY-MM-DD`.
     * @param params.reservationTime - Requested time, `HH:MM`.
     * @param params.tx - Optional transaction client.
     */
    async findActiveSlot({
        userId,
        venueId,
        reservationDate,
        reservationTime,
        tx
    }: {
        readonly userId: string;
        readonly venueId: string;
        readonly reservationDate: string;
        readonly reservationTime: string;
        readonly tx?: DrizzleClient;
    }): Promise<VenueReservation | null> {
        const rows = await this.getClient(tx)
            .select()
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.userId, userId),
                    eq(venueReservations.venueId, venueId),
                    eq(venueReservations.reservationDate, reservationDate),
                    eq(venueReservations.reservationTime, reservationTime),
                    inArray(venueReservations.status, [...HOLDING_STATUSES]),
                    isNull(venueReservations.deletedAt)
                )
            )
            .limit(1);
        return (rows[0] as VenueReservation | undefined) ?? null;
    }

    /**
     * Tells whether a short code is already taken. Soft-deleted rows count: the
     * unique index covers the whole table.
     *
     * @param params.shortCode - The candidate code.
     * @param params.tx - Optional transaction client.
     */
    async shortCodeExists({
        shortCode,
        tx
    }: {
        readonly shortCode: string;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        const rows = await this.getClient(tx)
            .select({ id: venueReservations.id })
            .from(venueReservations)
            .where(eq(venueReservations.shortCode, shortCode))
            .limit(1);
        return rows.length > 0;
    }

    /**
     * Counts the `REQUESTED` reservations one user holds at one venue.
     *
     * @param params.userId - The guest.
     * @param params.venueId - The venue.
     * @param params.tx - Optional transaction client.
     */
    async countPendingForUser({
        userId,
        venueId,
        tx
    }: {
        readonly userId: string;
        readonly venueId: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const rows = await this.getClient(tx)
            .select({ total: sql<string>`COUNT(*)` })
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.userId, userId),
                    eq(venueReservations.venueId, venueId),
                    eq(venueReservations.status, 'REQUESTED'),
                    isNull(venueReservations.deletedAt)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }

    /**
     * Counts the `CONFIRMED` reservations of a venue (any service date). A venue
     * with one cannot be deleted: the owner must cancel them first, which tells
     * each guest (spec 12, OQ-9 of HOS-2260).
     *
     * @param params.venueId - The venue.
     * @param params.tx - Optional transaction client.
     */
    async countConfirmedForVenue({
        venueId,
        tx
    }: {
        readonly venueId: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const rows = await this.getClient(tx)
            .select({ total: sql<string>`COUNT(*)` })
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.venueId, venueId),
                    eq(venueReservations.status, 'CONFIRMED'),
                    isNull(venueReservations.deletedAt)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }

    /**
     * Moves one reservation from any of `from` to `to`, only if it is STILL in
     * one of them: the `WHERE status IN (...)` is the compare-and-set that
     * settles a race with the expiry cron or another actor.
     *
     * @param params.id - The reservation.
     * @param params.from - The statuses the move is allowed from.
     * @param params.to - The new status.
     * @param params.set - Other columns to write in the same statement.
     * @param params.tx - Optional transaction client.
     * @returns The updated row, or `null` when no row matched (it was not in
     *   `from` any more, or it does not exist).
     */
    async transition({
        id,
        from,
        to,
        set,
        tx
    }: {
        readonly id: string;
        readonly from: readonly VenueReservationStatusEnum[];
        readonly to: VenueReservationStatusEnum;
        readonly set?: Partial<VenueReservation>;
        readonly tx?: DrizzleClient;
    }): Promise<VenueReservation | null> {
        const rows = await this.getClient(tx)
            .update(venueReservations)
            .set({ ...(set ?? {}), status: to, updatedAt: new Date() })
            .where(
                and(
                    eq(venueReservations.id, id),
                    inArray(venueReservations.status, [...from]),
                    isNull(venueReservations.deletedAt)
                )
            )
            .returning();
        return (rows[0] as VenueReservation | undefined) ?? null;
    }

    /**
     * Expires every `REQUESTED` reservation whose `expires_at` has passed, in
     * one statement, and returns the rows it moved.
     *
     * Idempotent by construction: a row already out of `REQUESTED` is not
     * matched, so a second run (or a concurrent one) returns nothing for it.
     *
     * @param params.now - The cutoff instant.
     * @param params.limit - Max rows per run.
     * @param params.tx - Optional transaction client.
     */
    async expireOverdue({
        now,
        limit,
        tx
    }: {
        readonly now: Date;
        readonly limit: number;
        readonly tx?: DrizzleClient;
    }): Promise<readonly VenueReservation[]> {
        const db = this.getClient(tx);
        const due = db
            .select({ id: venueReservations.id })
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.status, 'REQUESTED'),
                    lte(venueReservations.expiresAt, now),
                    isNull(venueReservations.deletedAt)
                )
            )
            .orderBy(asc(venueReservations.expiresAt))
            .limit(limit);
        const rows = await db
            .update(venueReservations)
            .set({ status: 'EXPIRED', updatedAt: now })
            .where(
                and(inArray(venueReservations.id, due), eq(venueReservations.status, 'REQUESTED'))
            )
            .returning();
        return rows as VenueReservation[];
    }

    /**
     * Blanks the PII (name, phone, note) of every reservation whose service
     * date is on or before `cutoffDate` and that is not anonymized yet, and
     * stamps `anonymized_at`. In the SAME transaction it blanks the
     * `display_name` of the members of those reservations (HOS-2277) and stamps
     * their `anonymized_at`: a member's name is a copy of a profile name, so it
     * leaves with the reservation. `group_name` is not personal data and stays.
     *
     * Idempotent: an anonymized row is not matched again. The counters derived
     * from the row (no-shows) stop counting it, because they only read rows
     * with `anonymized_at IS NULL`.
     *
     * @param params.cutoffDate - Latest service date to anonymize, `YYYY-MM-DD`.
     * @param params.now - The instant to stamp.
     * @param params.tx - Optional transaction client (the sweep opens its own otherwise).
     * @returns How many reservations were anonymized.
     */
    async anonymizeOverdue({
        cutoffDate,
        now,
        tx
    }: {
        readonly cutoffDate: string;
        readonly now: Date;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const run = async (client: DrizzleClient): Promise<number> => {
            const rows = await client
                .update(venueReservations)
                .set({
                    contactName: null,
                    contactPhone: null,
                    note: null,
                    anonymizedAt: now,
                    updatedAt: now
                })
                .where(
                    and(
                        isNull(venueReservations.anonymizedAt),
                        lte(venueReservations.reservationDate, cutoffDate)
                    )
                )
                .returning({ id: venueReservations.id });
            if (rows.length > 0) {
                await client
                    .update(venueReservationMembers)
                    .set({ displayName: null, anonymizedAt: now, updatedAt: now })
                    .where(
                        and(
                            inArray(
                                venueReservationMembers.reservationId,
                                rows.map((row) => row.id)
                            ),
                            isNull(venueReservationMembers.anonymizedAt)
                        )
                    );
            }
            return rows.length;
        };
        return tx ? run(tx) : getDb().transaction(run);
    }

    /**
     * Finds a live reservation by its group invite token.
     *
     * @param params.token - The 32-hex token of the invite link.
     * @param params.tx - Optional transaction client.
     * @returns The reservation, or `null` for an unknown token.
     */
    async findByInviteToken({
        token,
        tx
    }: {
        readonly token: string;
        readonly tx?: DrizzleClient;
    }): Promise<VenueReservation | null> {
        const rows = await this.getClient(tx)
            .select()
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.groupInviteToken, token),
                    isNull(venueReservations.deletedAt)
                )
            )
            .limit(1);
        return (rows[0] as VenueReservation | undefined) ?? null;
    }

    /**
     * Locks one reservation row (`SELECT ... FOR UPDATE`) and returns it. The
     * group join takes this lock, counts the CONFIRMED members and inserts,
     * all in ONE transaction, so concurrent joins queue here and the seat count
     * is never stale. MUST run inside a transaction: outside one the lock is
     * released at once and protects nothing.
     *
     * @param params.id - The reservation.
     * @param params.tx - The transaction client.
     * @returns The locked row, or `null` when it does not exist (or is deleted).
     */
    async lockReservationRow({
        id,
        tx
    }: {
        readonly id: string;
        readonly tx: DrizzleClient;
    }): Promise<VenueReservation | null> {
        const rows = await tx
            .select()
            .from(venueReservations)
            .where(and(eq(venueReservations.id, id), isNull(venueReservations.deletedAt)))
            .limit(1)
            .for('update');
        return (rows[0] as VenueReservation | undefined) ?? null;
    }

    /**
     * Counts, per user, the `NO_SHOW` reservations they have at ONE venue.
     *
     * The internal per-venue counter of OQ-8: computed, never stored, scoped to
     * the venue (a no-show elsewhere does not count) and blind to anonymized
     * rows (it is lost with them).
     *
     * @param params.venueId - The venue.
     * @param params.userIds - The guests to count for.
     * @param params.tx - Optional transaction client.
     * @returns A map `userId -> count` (users with none are absent).
     */
    async countNoShowsByUser({
        venueId,
        userIds,
        tx
    }: {
        readonly venueId: string;
        readonly userIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyMap<string, number>> {
        if (userIds.length === 0) return new Map();
        const rows = await this.getClient(tx)
            .select({
                userId: venueReservations.userId,
                total: sql<string>`COUNT(*)`
            })
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.venueId, venueId),
                    inArray(venueReservations.userId, [...userIds]),
                    eq(venueReservations.status, 'NO_SHOW'),
                    isNull(venueReservations.anonymizedAt),
                    isNull(venueReservations.deletedAt)
                )
            )
            .groupBy(venueReservations.userId);
        return new Map(rows.map((row) => [row.userId, Number(row.total)]));
    }

    /**
     * Counts a venue's `REQUESTED` reservations per service date, from
     * `fromDate` on, soonest date first.
     *
     * @param params.venueId - The venue.
     * @param params.fromDate - First service date to include, `YYYY-MM-DD`.
     * @param params.tx - Optional transaction client.
     */
    async countPendingByDate({
        venueId,
        fromDate,
        tx
    }: {
        readonly venueId: string;
        readonly fromDate: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly { readonly date: string; readonly count: number }[]> {
        const rows = await this.getClient(tx)
            .select({ date: venueReservations.reservationDate, total: sql<string>`COUNT(*)` })
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.venueId, venueId),
                    eq(venueReservations.status, 'REQUESTED'),
                    gte(venueReservations.reservationDate, fromDate),
                    isNull(venueReservations.deletedAt)
                )
            )
            .groupBy(venueReservations.reservationDate)
            .orderBy(asc(venueReservations.reservationDate));
        return rows.map((row) => ({ date: row.date, count: Number(row.total) }));
    }

    /**
     * Lists a venue's reservations of one service date, earliest arrival first.
     *
     * @param params.venueId - The venue.
     * @param params.reservationDate - Service date, `YYYY-MM-DD`.
     * @param params.status - Optional status filter.
     * @param params.tx - Optional transaction client.
     */
    async listForVenueDay({
        venueId,
        reservationDate,
        status,
        tx
    }: {
        readonly venueId: string;
        readonly reservationDate: string;
        readonly status?: VenueReservationStatusEnum;
        readonly tx?: DrizzleClient;
    }): Promise<readonly VenueReservation[]> {
        const rows = await this.getClient(tx)
            .select()
            .from(venueReservations)
            .where(
                and(
                    eq(venueReservations.venueId, venueId),
                    eq(venueReservations.reservationDate, reservationDate),
                    status ? eq(venueReservations.status, status) : undefined,
                    isNull(venueReservations.deletedAt)
                )
            )
            .orderBy(asc(venueReservations.reservationTime), asc(venueReservations.requestedAt));
        return rows as VenueReservation[];
    }

    /**
     * Lists a guest's own reservations, newest service date first.
     *
     * @param params.userId - The guest.
     * @param params.tx - Optional transaction client.
     */
    async listForUser({
        userId,
        tx
    }: {
        readonly userId: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly VenueReservation[]> {
        const rows = await this.getClient(tx)
            .select()
            .from(venueReservations)
            .where(and(eq(venueReservations.userId, userId), isNull(venueReservations.deletedAt)))
            .orderBy(
                sql`${venueReservations.reservationDate} DESC`,
                sql`${venueReservations.reservationTime} DESC`
            );
        return rows as VenueReservation[];
    }
}

/** Singleton instance of VenueReservationModel. */
export const venueReservationModel = new VenueReservationModel();
