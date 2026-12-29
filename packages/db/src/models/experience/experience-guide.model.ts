import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { experienceDepartures } from '../../schemas/experience/experience-departure.dbschema.ts';
import {
    type ExperienceGuideRow,
    experienceGuides
} from '../../schemas/experience/experience-guide.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Persistence for an owner's guide team. */
export class ExperienceGuideModel extends BaseModelImpl<ExperienceGuideRow> {
    protected table = experienceGuides;
    public entityName = 'experienceGuide';

    protected getTableName(): string {
        return 'experienceGuides';
    }

    /** Serializes the team cap check of one owner. */
    async lockOwner({ ownerId, tx }: { ownerId: string; tx: DrizzleClient }): Promise<void> {
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`experience-guides:${ownerId}`}, 0))`
        );
    }

    /** Live guides of the owner, ordered by name with stable ties. */
    async listForOwner({ ownerId }: { ownerId: string }): Promise<ExperienceGuideRow[]> {
        return getDb()
            .select()
            .from(this.table)
            .where(and(eq(this.table.ownerId, ownerId), isNull(this.table.deletedAt)))
            .orderBy(asc(this.table.name), asc(this.table.id));
    }

    /** Number of live guides of the owner. */
    async countForOwner({ ownerId, tx }: { ownerId: string; tx?: DrizzleClient }): Promise<number> {
        const [row] = await (tx ?? getDb())
            .select({ total: count() })
            .from(this.table)
            .where(and(eq(this.table.ownerId, ownerId), isNull(this.table.deletedAt)));
        return row?.total ?? 0;
    }

    /** Live guides among `ids` that belong to the owner. */
    async listByIds({
        ids,
        ownerId
    }: {
        ids: readonly string[];
        ownerId: string;
    }): Promise<ExperienceGuideRow[]> {
        if (ids.length === 0) return [];
        return getDb()
            .select()
            .from(this.table)
            .where(
                and(
                    inArray(this.table.id, [...ids]),
                    eq(this.table.ownerId, ownerId),
                    isNull(this.table.deletedAt)
                )
            );
    }

    /** Leaves every departure that had this guide without one. */
    async unassign({ guideId, tx }: { guideId: string; tx: DrizzleClient }): Promise<void> {
        await tx
            .update(experienceDepartures)
            .set({ guideId: null, updatedAt: new Date() })
            .where(eq(experienceDepartures.guideId, guideId));
    }

    /** Published experiences whose live departures show this guide (their pages go stale). */
    async listPublishedExperienceIds({
        guideId,
        tx
    }: {
        guideId: string;
        tx?: DrizzleClient;
    }): Promise<string[]> {
        const rows = await (tx ?? getDb())
            .selectDistinct({ id: experiences.id })
            .from(experienceDepartures)
            .innerJoin(experiences, eq(experiences.id, experienceDepartures.experienceId))
            .where(
                and(
                    eq(experienceDepartures.guideId, guideId),
                    isNull(experienceDepartures.deletedAt),
                    isNull(experiences.deletedAt),
                    eq(experiences.publicationStatus, 'PUBLISHED')
                )
            );
        return rows.map((row) => row.id);
    }
}
