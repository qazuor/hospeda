import { and, asc, count, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import {
    type ExperienceDepartureRow,
    experienceDepartures
} from '../../schemas/experience/experience-departure.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

const upcoming = (now: Date) =>
    and(gt(experienceDepartures.startsAt, now), ne(experienceDepartures.status, 'CANCELLED'));

/** Persistence and quota queries for experience outings. */
export class ExperienceDepartureModel extends BaseModelImpl<ExperienceDepartureRow> {
    protected table = experienceDepartures;
    public entityName = 'experienceDeparture';

    protected getTableName(): string {
        return 'experienceDepartures';
    }

    /** Serializes quota-changing operations, including across listings of one owner. */
    async lockOwner({ ownerId, tx }: { ownerId: string; tx: DrizzleClient }): Promise<void> {
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`experience-departures:${ownerId}`}, 0))`
        );
    }

    /** Reads the owner list, ordered with stable ties. */
    async listForExperience({
        experienceId
    }: {
        experienceId: string;
    }): Promise<ExperienceDepartureRow[]> {
        return getDb()
            .select()
            .from(this.table)
            .where(and(eq(this.table.experienceId, experienceId), isNull(this.table.deletedAt)))
            .orderBy(asc(this.table.startsAt), asc(this.table.id));
    }

    /** Start instants already used by a live (not deleted, not cancelled) departure. */
    async listLiveStartTimes({
        experienceId,
        tx
    }: {
        experienceId: string;
        tx: DrizzleClient;
    }): Promise<Date[]> {
        const rows = await tx
            .select({ startsAt: this.table.startsAt })
            .from(this.table)
            .where(
                and(
                    eq(this.table.experienceId, experienceId),
                    isNull(this.table.deletedAt),
                    ne(this.table.status, 'CANCELLED')
                )
            );
        return rows.map((row) => row.startsAt);
    }

    /** First eligible slots across the owner's published listings, then scoped to this listing. */
    async listUpcoming({
        experienceId,
        ownerId,
        now,
        limit,
        tx
    }: {
        experienceId: string;
        ownerId: string;
        now: Date;
        limit: number | null;
        tx?: DrizzleClient;
    }) {
        const db = tx ?? getDb();
        const eligible = db
            .select({
                id: this.table.id,
                experienceId: this.table.experienceId,
                startsAt: this.table.startsAt,
                status: this.table.status,
                capacity: this.table.capacity,
                guideId: this.table.guideId
            })
            .from(this.table)
            .innerJoin(experiences, eq(experiences.id, this.table.experienceId))
            .where(
                and(
                    eq(experiences.ownerId, ownerId),
                    eq(experiences.publicationStatus, 'PUBLISHED'),
                    isNull(experiences.deletedAt),
                    isNull(this.table.deletedAt),
                    upcoming(now),
                    limit === null ? eq(this.table.experienceId, experienceId) : undefined
                )
            )
            .orderBy(asc(this.table.startsAt), asc(this.table.id));
        const slots = (limit === null ? eligible : eligible.limit(limit)).as('visible_departures');
        return db
            .select()
            .from(slots)
            .where(eq(slots.experienceId, experienceId))
            .orderBy(asc(slots.startsAt), asc(slots.id));
    }

    /** Counts upcoming scheduled and full departures on the owner's live experiences. */
    async countForOwner({
        ownerId,
        now,
        tx
    }: {
        ownerId: string;
        now: Date;
        tx?: DrizzleClient;
    }): Promise<number> {
        const [row] = await (tx ?? getDb())
            .select({ total: count() })
            .from(this.table)
            .innerJoin(experiences, eq(experiences.id, this.table.experienceId))
            .where(
                and(
                    eq(experiences.ownerId, ownerId),
                    isNull(experiences.deletedAt),
                    isNull(this.table.deletedAt),
                    upcoming(now)
                )
            );
        return row?.total ?? 0;
    }
}
