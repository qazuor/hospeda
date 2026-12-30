import { ACCOMMODATION_CONVERSION_OPEN_STATUSES, mergedAccommodationSlug } from '@repo/schemas';
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import {
    accommodationConversionSources,
    accommodationConversions,
    type SelectAccommodationConversion
} from '../../schemas/accommodation/accommodation_conversion.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';

/** A row of `accommodation_conversion_source`. */
export type AccommodationConversionSource = typeof accommodationConversionSources.$inferSelect;

/** One row of the list of conversions the admin reads. */
export interface AccommodationConversionListRow
    extends Pick<
        SelectAccommodationConversion,
        | 'id'
        | 'kind'
        | 'status'
        | 'ownerId'
        | 'targetAccommodationId'
        | 'targetFamily'
        | 'preparedAt'
        | 'acceptedAt'
        | 'appliedAt'
        | 'createdAt'
    > {
    readonly targetName: string;
    readonly ownerName: string | null;
    /** The listings that take part, the target included. */
    readonly listingCount: number;
}

/** A listing that takes part in a conversion. */
export type AccommodationConversionListing = Pick<
    typeof accommodations.$inferSelect,
    'id' | 'name' | 'slug' | 'family' | 'publicationStatus'
>;

/**
 * Model of `accommodation_conversion` and its `_source` rows (HOS-55).
 *
 * Reads and writes rows only: the transitions, validation and locks live in the
 * service. Every write receives the caller's `tx`.
 */
export class AccommodationConversionModel extends BaseModelImpl<SelectAccommodationConversion> {
    protected table = accommodationConversions;
    public entityName = 'accommodationConversion';

    /** Drizzle relational query key: must match the table export name. */
    protected getTableName(): string {
        return 'accommodationConversions';
    }

    protected override readonly validRelationKeys = ['targetAccommodation', 'sources'] as const;

    /**
     * Finds the still-open conversion of a target listing, if any. There is at
     * most one: the partial unique index on `target_accommodation_id` covers the
     * open statuses.
     *
     * @param targetAccommodationId - The target listing.
     * @param tx - Optional transaction client.
     */
    async findOpenByTarget(
        targetAccommodationId: string,
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion | null> {
        try {
            const rows = await this.getClient(tx)
                .select()
                .from(accommodationConversions)
                .where(
                    and(
                        eq(accommodationConversions.targetAccommodationId, targetAccommodationId),
                        inArray(accommodationConversions.status, [
                            ...ACCOMMODATION_CONVERSION_OPEN_STATUSES
                        ])
                    )
                )
                .limit(1);
            return rows[0] ?? null;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findOpenByTarget',
                { targetAccommodationId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Lists the still-open source rows among the given listings. Backs the
     * "already in another conversion" validation: a listing whose source row is
     * `is_open` cannot join a second procedure.
     *
     * @param accommodationIds - The listings to probe.
     * @param tx - Optional transaction client.
     */
    async findOpenSourcesByAccommodationIds(
        accommodationIds: readonly string[],
        tx?: DrizzleClient
    ): Promise<AccommodationConversionSource[]> {
        if (accommodationIds.length === 0) return [];
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationConversionSources)
                .where(
                    and(
                        eq(accommodationConversionSources.isOpen, true),
                        inArray(accommodationConversionSources.accommodationId, [
                            ...accommodationIds
                        ])
                    )
                );
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findOpenSourcesByAccommodationIds',
                { accommodationIds },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Lists every source row of a conversion, open or closed.
     *
     * @param conversionId - The conversion.
     * @param tx - Optional transaction client.
     */
    async listSources(
        conversionId: string,
        tx?: DrizzleClient
    ): Promise<AccommodationConversionSource[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, conversionId));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'listSources',
                { conversionId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Lists the listings that take part in a conversion, the target included, by name. A listing
     * a merge deleted is still listed, with the address it was left with.
     *
     * @param conversionId - The conversion.
     * @param tx - Optional transaction client.
     */
    async listListings(
        conversionId: string,
        tx?: DrizzleClient
    ): Promise<AccommodationConversionListing[]> {
        try {
            return await this.getClient(tx)
                .select({
                    id: accommodations.id,
                    name: accommodations.name,
                    slug: accommodations.slug,
                    family: accommodations.family,
                    publicationStatus: accommodations.publicationStatus
                })
                .from(accommodationConversionSources)
                .innerJoin(
                    accommodations,
                    eq(accommodations.id, accommodationConversionSources.accommodationId)
                )
                .where(eq(accommodationConversionSources.conversionId, conversionId))
                .orderBy(asc(accommodations.name), asc(accommodations.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'listListings',
                { conversionId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Reads one page of the conversions, the newest first. The plan and the snapshot are left out:
     * they can be large, and a list does not show them.
     *
     * @param input.status - Only the ones with this status.
     * @param input.page - From 1.
     * @param tx - Optional transaction client.
     * @returns The page and how many conversions the filter matches.
     */
    async listPage(
        {
            status,
            page,
            pageSize
        }: {
            readonly status?: SelectAccommodationConversion['status'];
            readonly page: number;
            readonly pageSize: number;
        },
        tx?: DrizzleClient
    ): Promise<{ readonly items: AccommodationConversionListRow[]; readonly total: number }> {
        const conversion = accommodationConversions;
        try {
            const db = this.getClient(tx);
            const where = status === undefined ? undefined : eq(conversion.status, status);
            const [totals] = await db.select({ total: count() }).from(conversion).where(where);
            const items = await db
                .select({
                    id: conversion.id,
                    kind: conversion.kind,
                    status: conversion.status,
                    ownerId: conversion.ownerId,
                    targetAccommodationId: conversion.targetAccommodationId,
                    targetFamily: conversion.targetFamily,
                    preparedAt: conversion.preparedAt,
                    acceptedAt: conversion.acceptedAt,
                    appliedAt: conversion.appliedAt,
                    createdAt: conversion.createdAt,
                    targetName: accommodations.name,
                    ownerName: users.displayName,
                    listingCount: sql<number>`(
                        SELECT count(*)::int FROM ${accommodationConversionSources}
                        WHERE ${accommodationConversionSources.conversionId} = ${conversion.id})`
                })
                .from(conversion)
                .innerJoin(accommodations, eq(accommodations.id, conversion.targetAccommodationId))
                .innerJoin(users, eq(users.id, conversion.ownerId))
                .where(where)
                .orderBy(desc(conversion.createdAt), asc(conversion.id))
                .limit(pageSize)
                .offset((page - 1) * pageSize);
            return { items, total: totals?.total ?? 0 };
        } catch (error) {
            throw new DbError(
                this.entityName,
                'listPage',
                { status, page, pageSize },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Inserts the source rows of a new conversion: the target plus every origin,
     * all `is_open`. Called in the same transaction that creates the conversion.
     *
     * @param rows - `{ conversionId, accommodationId, isOpen }` rows.
     * @param tx - The transaction client (required: the caller owns the boundary).
     */
    async insertSources(
        rows: readonly { conversionId: string; accommodationId: string }[],
        tx: DrizzleClient
    ): Promise<AccommodationConversionSource[]> {
        try {
            return await tx
                .insert(accommodationConversionSources)
                .values(rows.map((row) => ({ ...row, isOpen: true })))
                .returning();
        } catch (error) {
            throw new DbError(
                this.entityName,
                'insertSources',
                { count: rows.length },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Closes every still-open source row of a conversion in one statement: when
     * the procedure ends (`DECLINED`, `CANCELLED`, `APPLIED`) the listings are
     * freed to join another one.
     *
     * @param conversionId - The conversion.
     * @param tx - The transaction client.
     * @returns The number of rows closed.
     */
    async closeSources(conversionId: string, tx: DrizzleClient): Promise<number> {
        try {
            const result = await tx
                .update(accommodationConversionSources)
                .set({ isOpen: false })
                .where(
                    and(
                        eq(accommodationConversionSources.conversionId, conversionId),
                        eq(accommodationConversionSources.isOpen, true)
                    )
                )
                .returning();
            return result.length;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'closeSources',
                { conversionId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Deletes (soft) a listing that a merge joined to another one. It frees its slug, which the
     * caller records for the listing that stays, and empties its address exception.
     *
     * It is not one of the delete doors, on purpose: those disconnect calendars and erase content,
     * and here all of it passed to the other listing or has to stay. Only the merge calls it, with
     * the row already locked. `scripts/check-listing-delete-doors.ts` looks for `softDelete` calls
     * and does not see this write, so it is declared in `outOfScope` of
     * `scripts/guards/listing-delete-doors.json`.
     *
     * One statement: with the exception emptied first, a published listing would clash with another
     * of its owner at the same address. The publication status does not change. The favourites it
     * still has are erased by a trigger.
     *
     * @param input.accommodationId - The listing that goes away.
     * @param input.retiredById - Who applies the merge.
     * @param input.retiredAt - When.
     * @param tx - The transaction of the merge.
     * @returns The slug it had.
     * @throws {DbError} When it does not exist or was already deleted.
     */
    async retireSource(
        {
            accommodationId,
            retiredById,
            retiredAt
        }: {
            readonly accommodationId: string;
            readonly retiredById: string;
            readonly retiredAt: Date;
        },
        tx: DrizzleClient
    ): Promise<{ readonly slug: string }> {
        try {
            const isLive = and(
                eq(accommodations.id, accommodationId),
                isNull(accommodations.deletedAt)
            );
            const [listing] = await tx
                .select({ slug: accommodations.slug })
                .from(accommodations)
                .where(isLive)
                .for('update');
            if (!listing) throw new Error('The listing does not exist or was already deleted');
            await tx
                .update(accommodations)
                .set({
                    slug: mergedAccommodationSlug(accommodationId),
                    deletedAt: retiredAt,
                    deletedById: retiredById,
                    updatedById: retiredById,
                    locationExceptionBy: null,
                    locationExceptionReason: null,
                    locationExceptionAt: null,
                    locationExceptionKey: null
                })
                .where(isLive);
            return listing;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'retireSource',
                { accommodationId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Moves a conversion from `from` to `to` with a guarded `UPDATE ... WHERE id
     * AND status = from`. Returns the updated row, or `null` when the row no
     * longer had `from` — somebody else got there first.
     *
     * @param id - The conversion.
     * @param from - The status the row must still hold.
     * @param to - The new status.
     * @param patch - Extra columns to set in the same statement (e.g. `updatedById`).
     * @param expectedPlanHash - When set, the row must also still carry this hash;
     *   guards `accept` against a plan saved and re-sent between the read and the UPDATE.
     * @param tx - The transaction client.
     */
    async transition(
        {
            id,
            from,
            to,
            patch,
            expectedPlanHash
        }: {
            readonly id: string;
            readonly from: SelectAccommodationConversion['status'];
            readonly to: SelectAccommodationConversion['status'];
            readonly patch?: Record<string, unknown>;
            readonly expectedPlanHash?: string;
        },
        tx: DrizzleClient
    ): Promise<SelectAccommodationConversion | null> {
        try {
            const result = await tx
                .update(accommodationConversions)
                .set({ status: to, updatedAt: new Date(), ...patch })
                .where(
                    and(
                        eq(accommodationConversions.id, id),
                        eq(accommodationConversions.status, from),
                        ...(expectedPlanHash === undefined
                            ? []
                            : [eq(accommodationConversions.planHash, expectedPlanHash)])
                    )
                )
                .returning();
            return result[0] ?? null;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'transition',
                { id, from, to },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }
}

/** Singleton instance of AccommodationConversionModel for use across the application. */
export const accommodationConversionModel = new AccommodationConversionModel();
