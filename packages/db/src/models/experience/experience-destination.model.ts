import { DestinationTypeEnum } from '@repo/schemas';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { destinations } from '../../schemas/destination/destination.dbschema.ts';
import { rExperienceDestination } from '../../schemas/experience/r_experience_destination.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Minimal destination summary of an experience's additional destination. */
export interface ExperienceAdditionalDestination {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
}

/**
 * DB access for the `r_experience_destination` join table (HOS-2640).
 *
 * The PRIMARY row is NOT written here: `experiences.destination_id` is the
 * source of truth and a trigger mirrors it into the join table. This model only
 * reads the set and replaces the ADDITIONAL (non-primary) rows.
 */
export class ExperienceDestinationModel {
    /**
     * Reads the additional (non-primary) destinations of several experiences in
     * one query, so a list does not go N+1.
     *
     * @param params.experienceIds - Experiences to read.
     * @param params.tx - Optional transaction client.
     * @returns Map experienceId -> additional destinations ordered by name.
     */
    async findAdditionalByExperienceIds({
        experienceIds,
        tx
    }: {
        readonly experienceIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<Map<string, ExperienceAdditionalDestination[]>> {
        const result = new Map<string, ExperienceAdditionalDestination[]>();
        if (experienceIds.length === 0) return result;
        const rows = await (tx ?? getDb())
            .select({
                experienceId: rExperienceDestination.experienceId,
                id: destinations.id,
                name: destinations.name,
                slug: destinations.slug
            })
            .from(rExperienceDestination)
            .innerJoin(destinations, eq(destinations.id, rExperienceDestination.destinationId))
            .where(
                and(
                    inArray(rExperienceDestination.experienceId, [...experienceIds]),
                    eq(rExperienceDestination.isPrimary, false)
                )
            )
            .orderBy(asc(destinations.name), asc(destinations.id));
        for (const row of rows) {
            const list = result.get(row.experienceId) ?? [];
            list.push({ id: row.id, name: row.name, slug: row.slug });
            result.set(row.experienceId, list);
        }
        return result;
    }

    /**
     * Returns which of the given destination ids are live CITY destinations, the
     * only kind a listing can be linked to (same rule as the primary destination).
     *
     * @param params.destinationIds - Ids to check.
     * @param params.tx - Optional transaction client.
     * @returns The subset of ids that exist, are not deleted and are CITY type.
     */
    async findCityDestinationIds({
        destinationIds,
        tx
    }: {
        readonly destinationIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<string[]> {
        if (destinationIds.length === 0) return [];
        const rows = await (tx ?? getDb())
            .select({ id: destinations.id })
            .from(destinations)
            .where(
                and(
                    inArray(destinations.id, [...destinationIds]),
                    eq(destinations.destinationType, DestinationTypeEnum.CITY),
                    isNull(destinations.deletedAt)
                )
            );
        return rows.map((row) => row.id);
    }

    /**
     * Replaces the ADDITIONAL destinations of an experience with exactly the given
     * set. The primary row is never touched. Must run inside the caller's
     * transaction and after the experience row is written (the trigger has then
     * already mirrored the primary).
     *
     * The DB trigger caps the total at 5 and raises when exceeded.
     *
     * @param params.experienceId - Experience to update.
     * @param params.destinationIds - The full desired additional set (no primary).
     * @param params.tx - Optional transaction client.
     */
    async replaceAdditional({
        experienceId,
        destinationIds,
        tx
    }: {
        readonly experienceId: string;
        readonly destinationIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<void> {
        const db = tx ?? getDb();
        const keep = [...destinationIds];
        await db
            .delete(rExperienceDestination)
            .where(
                and(
                    eq(rExperienceDestination.experienceId, experienceId),
                    eq(rExperienceDestination.isPrimary, false),
                    keep.length > 0
                        ? notInArray(rExperienceDestination.destinationId, keep)
                        : sql`true`
                )
            );
        if (keep.length === 0) return;
        await db
            .insert(rExperienceDestination)
            .values(
                keep.map((destinationId) => ({ experienceId, destinationId, isPrimary: false }))
            )
            .onConflictDoNothing();
    }
}

/** Singleton instance of ExperienceDestinationModel. */
export const experienceDestinationModel = new ExperienceDestinationModel();
