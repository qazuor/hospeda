import { and, asc, count, desc, eq, gt, inArray, isNull, lte, sql, sum } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { experienceDepartures } from '../../schemas/experience/experience-departure.dbschema.ts';
import {
    type ExperienceReservationRow,
    experienceDepartureReservations
} from '../../schemas/experience/experience-reservation.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

const LIVE = ['REQUESTED', 'CONFIRMED'] as const;

/** A reservation with the outing and listing it belongs to. */
export interface ExperienceReservationRecord {
    readonly reservation: ExperienceReservationRow;
    readonly startsAt: Date;
    readonly guideId: string | null;
    readonly experience: {
        readonly id: string;
        readonly name: string;
        readonly slug: string;
        readonly ownerId: string | null;
    };
}

/** Persistence of departure reservations. */
export class ExperienceReservationModel extends BaseModelImpl<ExperienceReservationRow> {
    protected table = experienceDepartureReservations;
    public entityName = 'experienceReservation';

    protected getTableName(): string {
        return 'experienceDepartureReservations';
    }

    /** Serializes the per-traveller caps across departures. */
    async lockUser({ userId, tx }: { userId: string; tx: DrizzleClient }): Promise<void> {
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`experience-reservation:${userId}`}, 0))`
        );
    }

    /** Locks the departure row: every write that depends on the seat count goes through here. */
    async lockDeparture({ departureId, tx }: { departureId: string; tx: DrizzleClient }) {
        const [row] = await tx
            .select()
            .from(experienceDepartures)
            .where(
                and(
                    eq(experienceDepartures.id, departureId),
                    isNull(experienceDepartures.deletedAt)
                )
            )
            .for('update');
        return row ?? null;
    }

    /**
     * Locks one reservation row and returns its current state. The expiry sweep
     * does not take the departure lock, so a decision must hold this one.
     * Take {@link lockDeparture} first.
     */
    async lockReservation({ reservationId, tx }: { reservationId: string; tx: DrizzleClient }) {
        const [row] = await tx
            .select()
            .from(this.table)
            .where(and(eq(this.table.id, reservationId), isNull(this.table.deletedAt)))
            .for('update');
        return row ?? null;
    }

    /** Confirmed seats and pending requests per departure. */
    async tallies({
        departureIds,
        tx
    }: {
        departureIds: readonly string[];
        tx?: DrizzleClient;
    }): Promise<Map<string, { confirmed: number; pending: number }>> {
        const out = new Map<string, { confirmed: number; pending: number }>();
        if (departureIds.length === 0) return out;
        const rows = await (tx ?? getDb())
            .select({
                departureId: this.table.departureId,
                status: this.table.status,
                seats: sum(this.table.partySize),
                requests: count()
            })
            .from(this.table)
            .where(
                and(
                    inArray(this.table.departureId, [...departureIds]),
                    inArray(this.table.status, [...LIVE]),
                    isNull(this.table.deletedAt)
                )
            )
            .groupBy(this.table.departureId, this.table.status);
        for (const row of rows) {
            const entry = out.get(row.departureId) ?? { confirmed: 0, pending: 0 };
            if (row.status === 'CONFIRMED') entry.confirmed = Number(row.seats ?? 0);
            else entry.pending = row.requests;
            out.set(row.departureId, entry);
        }
        return out;
    }

    /** Pending requests of one traveller at one experience. */
    async countPending({
        userId,
        experienceId,
        tx
    }: {
        userId: string;
        experienceId: string;
        tx: DrizzleClient;
    }): Promise<number> {
        const [row] = await tx
            .select({ total: count() })
            .from(this.table)
            .where(
                and(
                    eq(this.table.userId, userId),
                    eq(this.table.experienceId, experienceId),
                    eq(this.table.status, 'REQUESTED'),
                    isNull(this.table.deletedAt)
                )
            );
        return row?.total ?? 0;
    }

    /** Whether the traveller already has a live request on the departure. */
    async hasLive({
        userId,
        departureId,
        tx
    }: {
        userId: string;
        departureId: string;
        tx: DrizzleClient;
    }): Promise<boolean> {
        const [row] = await tx
            .select({ id: this.table.id })
            .from(this.table)
            .where(
                and(
                    eq(this.table.userId, userId),
                    eq(this.table.departureId, departureId),
                    inArray(this.table.status, [...LIVE]),
                    isNull(this.table.deletedAt)
                )
            )
            .limit(1);
        return Boolean(row);
    }

    /** Reservations with their outing and listing, newest outing first. */
    async listRecords({
        userId,
        experienceId,
        departureId,
        ids,
        tx
    }: {
        userId?: string;
        experienceId?: string;
        departureId?: string;
        ids?: readonly string[];
        tx?: DrizzleClient;
    }): Promise<ExperienceReservationRecord[]> {
        if (ids && ids.length === 0) return [];
        return (tx ?? getDb())
            .select({
                reservation: experienceDepartureReservations,
                startsAt: experienceDepartures.startsAt,
                guideId: experienceDepartures.guideId,
                experience: {
                    id: experiences.id,
                    name: experiences.name,
                    slug: experiences.slug,
                    ownerId: experiences.ownerId
                }
            })
            .from(this.table)
            .innerJoin(experienceDepartures, eq(experienceDepartures.id, this.table.departureId))
            .innerJoin(experiences, eq(experiences.id, this.table.experienceId))
            .where(
                and(
                    isNull(this.table.deletedAt),
                    userId ? eq(this.table.userId, userId) : undefined,
                    experienceId ? eq(this.table.experienceId, experienceId) : undefined,
                    departureId ? eq(this.table.departureId, departureId) : undefined,
                    ids ? inArray(this.table.id, [...ids]) : undefined
                )
            )
            .orderBy(desc(experienceDepartures.startsAt), asc(this.table.requestedAt));
    }

    /** Cancels every live reservation of a departure as the owner side; returns their ids. */
    async cancelLiveForDeparture({
        departureId,
        actorId,
        note,
        now,
        tx
    }: {
        departureId: string;
        actorId: string;
        note: string | null;
        now: Date;
        tx: DrizzleClient;
    }): Promise<string[]> {
        const rows = await tx
            .update(this.table)
            .set({
                status: 'CANCELLED_BY_OWNER',
                decisionNote: note,
                cancelledAt: now,
                updatedAt: now,
                updatedById: actorId
            })
            .where(
                and(
                    eq(this.table.departureId, departureId),
                    inArray(this.table.status, [...LIVE]),
                    isNull(this.table.deletedAt)
                )
            )
            .returning({ id: this.table.id });
        return rows.map((row) => row.id);
    }

    /** Recomputes the answer deadline of pending requests after the outing moved. */
    async moveDeadlines({
        departureId,
        startsAt,
        responseHours,
        beforeStartHours,
        tx
    }: {
        departureId: string;
        startsAt: Date;
        responseHours: number;
        beforeStartHours: number;
        tx: DrizzleClient;
    }): Promise<void> {
        await tx.execute(sql`
            UPDATE experience_departure_reservation
            SET expires_at = GREATEST(
                    requested_at + interval '1 second',
                    LEAST(
                        requested_at + make_interval(hours => ${responseHours}),
                        ${startsAt.toISOString()}::timestamptz - make_interval(hours => ${beforeStartHours})
                    )
                )
            WHERE departure_id = ${departureId} AND status = 'REQUESTED'`);
    }

    /** Moves overdue requests to EXPIRED; returns the ids it moved (once). */
    async expireOverdue({ now, limit }: { now: Date; limit: number }): Promise<string[]> {
        const db = getDb();
        const due = db
            .select({ id: this.table.id })
            .from(this.table)
            .where(
                and(
                    eq(this.table.status, 'REQUESTED'),
                    lte(this.table.expiresAt, now),
                    isNull(this.table.deletedAt)
                )
            )
            .orderBy(asc(this.table.expiresAt))
            .limit(limit);
        const rows = await db
            .update(this.table)
            .set({ status: 'EXPIRED', updatedAt: now })
            .where(and(inArray(this.table.id, due), eq(this.table.status, 'REQUESTED')))
            .returning({ id: this.table.id });
        return rows.map((row) => row.id);
    }

    /** Blanks name, phone and note of reservations whose outing started before `cutoff`. */
    async anonymizeOverdue({ cutoff, now }: { cutoff: Date; now: Date }): Promise<number> {
        const db = getDb();
        const old = db
            .select({ id: experienceDepartures.id })
            .from(experienceDepartures)
            .where(lte(experienceDepartures.startsAt, cutoff));
        const rows = await db
            .update(this.table)
            .set({
                contactName: null,
                contactPhone: null,
                note: null,
                anonymizedAt: now,
                updatedAt: now
            })
            .where(and(isNull(this.table.anonymizedAt), inArray(this.table.departureId, old)))
            .returning({ id: this.table.id });
        return rows.length;
    }

    /** Whether the experience holds confirmed seats on an outing still to come. */
    async hasConfirmedFuture({
        experienceId,
        now
    }: {
        experienceId: string;
        now: Date;
    }): Promise<boolean> {
        const [row] = await getDb()
            .select({ id: this.table.id })
            .from(this.table)
            .innerJoin(experienceDepartures, eq(experienceDepartures.id, this.table.departureId))
            .where(
                and(
                    eq(this.table.experienceId, experienceId),
                    eq(this.table.status, 'CONFIRMED'),
                    isNull(this.table.deletedAt),
                    gt(experienceDepartures.startsAt, now)
                )
            )
            .limit(1);
        return Boolean(row);
    }
}
