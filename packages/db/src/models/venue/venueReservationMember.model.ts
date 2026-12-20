import type {
    VenueReservationMember,
    VenueReservationMemberStatusEnum,
    VenueReservationStatusEnum
} from '@repo/schemas';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import { venueReservations } from '../../schemas/venue/venue_reservation.dbschema.ts';
import { venueReservationMembers } from '../../schemas/venue/venue_reservation_member.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The statuses a group member can be moved to when the reservation is cancelled. */
export type VenueReservationMemberCancelStatus = Extract<
    VenueReservationMemberStatusEnum,
    'CANCELLED_BY_VENUE' | 'CANCELLED_BY_ORGANIZER'
>;

/** One membership with the reservation and venue columns the member view needs. */
export interface VenueReservationMembershipRow {
    readonly id: string;
    readonly status: VenueReservationMemberStatusEnum;
    readonly reservationId: string;
    readonly groupName: string | null;
    readonly reservationDate: string;
    readonly reservationTime: string;
    readonly reservationStatus: VenueReservationStatusEnum;
    readonly venueName: string | null;
    readonly venueSlug: string | null;
}

/**
 * VenueReservationMemberModel — DB access for `venue_reservation_member` (HOS-2277).
 *
 * The join runs in ONE transaction: `VenueReservationModel.lockReservationRow`,
 * then {@link VenueReservationMemberModel.countConfirmed}, then `create`. The
 * counting queries here never lock; the lock belongs to the reservation row.
 */
export class VenueReservationMemberModel extends BaseModelImpl<VenueReservationMember> {
    protected table = venueReservationMembers;
    public entityName = 'venueReservationMembers';

    protected getTableName(): string {
        return 'venueReservationMembers';
    }

    /**
     * Counts the CONFIRMED members of one reservation (the organizer is not a member).
     * Call it AFTER locking the reservation row, in the same transaction.
     *
     * @param params.reservationId - The group reservation.
     * @param params.tx - The transaction that holds the lock.
     */
    async countConfirmed({
        reservationId,
        tx
    }: {
        readonly reservationId: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const rows = await this.getClient(tx)
            .select({ total: sql<string>`COUNT(*)` })
            .from(venueReservationMembers)
            .where(
                and(
                    eq(venueReservationMembers.reservationId, reservationId),
                    eq(venueReservationMembers.status, 'CONFIRMED'),
                    isNull(venueReservationMembers.deletedAt)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }

    /**
     * Finds the CONFIRMED membership one account holds in one group, if any.
     *
     * @param params.reservationId - The group reservation.
     * @param params.userId - The account.
     * @param params.tx - Optional transaction client.
     */
    async findActiveByUserAndReservation({
        reservationId,
        userId,
        tx
    }: {
        readonly reservationId: string;
        readonly userId: string;
        readonly tx?: DrizzleClient;
    }): Promise<VenueReservationMember | null> {
        const rows = await this.getClient(tx)
            .select()
            .from(venueReservationMembers)
            .where(
                and(
                    eq(venueReservationMembers.reservationId, reservationId),
                    eq(venueReservationMembers.userId, userId),
                    eq(venueReservationMembers.status, 'CONFIRMED'),
                    isNull(venueReservationMembers.deletedAt)
                )
            )
            .limit(1);
        return (rows[0] as VenueReservationMember | undefined) ?? null;
    }

    /**
     * Counts the CONFIRMED members of many reservations with ONE grouped query
     * (the venue's day panel must not cost one read per group).
     *
     * @param params.reservationIds - The reservations to count for.
     * @param params.tx - Optional transaction client.
     * @returns `reservationId -> confirmed members`; reservations with none are absent.
     */
    async countConfirmedByReservations({
        reservationIds,
        tx
    }: {
        readonly reservationIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyMap<string, number>> {
        if (reservationIds.length === 0) return new Map();
        const rows = await this.getClient(tx)
            .select({
                reservationId: venueReservationMembers.reservationId,
                total: sql<string>`COUNT(*)`
            })
            .from(venueReservationMembers)
            .where(
                and(
                    inArray(venueReservationMembers.reservationId, [...reservationIds]),
                    eq(venueReservationMembers.status, 'CONFIRMED'),
                    isNull(venueReservationMembers.deletedAt)
                )
            )
            .groupBy(venueReservationMembers.reservationId);
        return new Map(rows.map((row) => [row.reservationId, Number(row.total)]));
    }

    /**
     * Lists the CONFIRMED members of one reservation, earliest join first.
     *
     * @param params.reservationId - The group reservation.
     * @param params.tx - Optional transaction client.
     */
    async listConfirmedByReservation({
        reservationId,
        tx
    }: {
        readonly reservationId: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly VenueReservationMember[]> {
        const grouped = await this.listConfirmedByReservations({
            reservationIds: [reservationId],
            tx
        });
        return grouped.get(reservationId) ?? [];
    }

    /**
     * Lists the CONFIRMED members of many reservations with ONE query, earliest
     * join first inside each reservation.
     *
     * @param params.reservationIds - The reservations to list for.
     * @param params.tx - Optional transaction client.
     * @returns `reservationId -> members`; reservations with none are absent.
     */
    async listConfirmedByReservations({
        reservationIds,
        tx
    }: {
        readonly reservationIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyMap<string, readonly VenueReservationMember[]>> {
        if (reservationIds.length === 0) return new Map();
        const rows = (await this.getClient(tx)
            .select()
            .from(venueReservationMembers)
            .where(
                and(
                    inArray(venueReservationMembers.reservationId, [...reservationIds]),
                    eq(venueReservationMembers.status, 'CONFIRMED'),
                    isNull(venueReservationMembers.deletedAt)
                )
            )
            .orderBy(asc(venueReservationMembers.joinedAt))) as VenueReservationMember[];
        const grouped = new Map<string, VenueReservationMember[]>();
        for (const row of rows) {
            const list = grouped.get(row.reservationId) ?? [];
            list.push(row);
            grouped.set(row.reservationId, list);
        }
        return grouped;
    }

    /**
     * Moves EVERY CONFIRMED member of a reservation to a cancelled status in one
     * statement and returns the rows it moved, so the caller can notify each one.
     * Idempotent: a second call finds no CONFIRMED member and returns nothing.
     *
     * @param params.reservationId - The cancelled group reservation.
     * @param params.to - `CANCELLED_BY_VENUE` or `CANCELLED_BY_ORGANIZER`.
     * @param params.now - The instant to stamp.
     * @param params.tx - Optional transaction client.
     * @returns The affected rows (they still carry `userId` and `displayName`).
     */
    async cancelAllConfirmed({
        reservationId,
        to,
        now,
        tx
    }: {
        readonly reservationId: string;
        readonly to: VenueReservationMemberCancelStatus;
        readonly now: Date;
        readonly tx?: DrizzleClient;
    }): Promise<readonly VenueReservationMember[]> {
        const rows = await this.getClient(tx)
            .update(venueReservationMembers)
            .set({ status: to, updatedAt: now })
            .where(
                and(
                    eq(venueReservationMembers.reservationId, reservationId),
                    eq(venueReservationMembers.status, 'CONFIRMED'),
                    isNull(venueReservationMembers.deletedAt)
                )
            )
            .returning();
        return rows as VenueReservationMember[];
    }

    /**
     * Moves one membership out of CONFIRMED, only if it is STILL CONFIRMED (the
     * compare-and-set that settles a race between a leave and a cancellation).
     * Stamps `left_at` when the target is `LEFT`.
     *
     * @param params.id - The membership.
     * @param params.to - The new status.
     * @param params.now - The instant to stamp.
     * @param params.tx - Optional transaction client.
     * @returns The updated row, or `null` when it was not CONFIRMED any more.
     */
    async updateStatus({
        id,
        to,
        now,
        tx
    }: {
        readonly id: string;
        readonly to: Exclude<VenueReservationMemberStatusEnum, 'CONFIRMED'>;
        readonly now: Date;
        readonly tx?: DrizzleClient;
    }): Promise<VenueReservationMember | null> {
        const rows = await this.getClient(tx)
            .update(venueReservationMembers)
            .set({ status: to, updatedAt: now, ...(to === 'LEFT' ? { leftAt: now } : {}) })
            .where(
                and(
                    eq(venueReservationMembers.id, id),
                    eq(venueReservationMembers.status, 'CONFIRMED'),
                    isNull(venueReservationMembers.deletedAt)
                )
            )
            .returning();
        return (rows[0] as VenueReservationMember | undefined) ?? null;
    }

    /**
     * Lists an account's own memberships with the reservation and venue columns the
     * member view needs, newest service date first. Only the member's own rows and
     * the group's public facts: never another member and never the organizer.
     *
     * @param params.userId - The account.
     * @param params.tx - Optional transaction client.
     */
    async listByUser({
        userId,
        tx
    }: {
        readonly userId: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly VenueReservationMembershipRow[]> {
        const rows = await this.getClient(tx)
            .select({
                id: venueReservationMembers.id,
                status: venueReservationMembers.status,
                reservationId: venueReservations.id,
                groupName: venueReservations.groupName,
                reservationDate: venueReservations.reservationDate,
                reservationTime: venueReservations.reservationTime,
                reservationStatus: venueReservations.status,
                venueName: venues.name,
                venueSlug: venues.slug
            })
            .from(venueReservationMembers)
            .innerJoin(
                venueReservations,
                eq(venueReservations.id, venueReservationMembers.reservationId)
            )
            .leftJoin(venues, eq(venues.id, venueReservations.venueId))
            .where(
                and(
                    eq(venueReservationMembers.userId, userId),
                    isNull(venueReservationMembers.deletedAt),
                    isNull(venueReservations.deletedAt)
                )
            )
            .orderBy(
                desc(venueReservations.reservationDate),
                desc(venueReservations.reservationTime)
            );
        return rows as VenueReservationMembershipRow[];
    }
}

/** Singleton instance of VenueReservationMemberModel. */
export const venueReservationMemberModel = new VenueReservationMemberModel();
