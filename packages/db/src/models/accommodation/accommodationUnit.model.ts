import type { AccommodationFamily, UnitStatus } from '@repo/schemas';
import { and, asc, count, eq, exists, inArray, isNull, ne, not, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BaseModelImpl } from '../../base/base.model.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import {
    accommodationUnits,
    type SelectAccommodationUnit
} from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { hasRestorableArchiveOrigin } from '../listing/restorable-archive.sql.ts';

/**
 * Model of `accommodation_unit`: one real cabin, apartment or room, with its own calendar (HOS-55).
 *
 * Reads and writes rows only: the business rules and the locks live in the services. It is the only
 * writer of `status` (`scripts/check-unit-status-writers.ts`).
 */
export class AccommodationUnitModel extends BaseModelImpl<SelectAccommodationUnit> {
    protected table = accommodationUnits;
    public entityName = 'accommodationUnits';

    /** Drizzle relational query key: must match the table export name. */
    protected getTableName(): string {
        return 'accommodationUnits';
    }

    protected override readonly validRelationKeys = ['accommodation', 'unitGroup'] as const;

    /**
     * Lists the live units of a listing, in any status, in the owner's order.
     *
     * @param input.accommodationId - The listing.
     * @param input.tx - Optional transaction client.
     */
    async findByAccommodation({
        accommodationId,
        tx
    }: {
        readonly accommodationId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationUnit[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        eq(accommodationUnits.accommodationId, accommodationId),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByAccommodation',
                { accommodationId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Lists the live units of a group, in any status, in the owner's order.
     *
     * @param input.unitGroupId - The unit group.
     * @param input.tx - Optional transaction client.
     */
    async findByUnitGroup({
        unitGroupId,
        tx
    }: {
        readonly unitGroupId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationUnit[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        eq(accommodationUnits.unitGroupId, unitGroupId),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByUnitGroup',
                { unitGroupId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Lists the live units, in any status, of many listings in one query, in the owner's order.
     *
     * @param input.accommodationIds - The listings. None answers an empty list without a query.
     * @param input.tx - Optional transaction client.
     */
    async findByAccommodationIds({
        accommodationIds,
        tx
    }: {
        readonly accommodationIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationUnit[]> {
        if (accommodationIds.length === 0) return [];
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        inArray(accommodationUnits.accommodationId, [...accommodationIds]),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByAccommodationIds',
                { count: accommodationIds.length },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Counts the units that use the owner's cap of a family: the published ones, in service or not,
     * of their published listings, and of the ones that billing took down, or that were archived
     * from a status that may come back, only because every published unit is out of service. Those
     * keep their place.
     *
     * It does not know whether a hidden listing lacks something to come back: the publication
     * rules leave those out on top of this.
     *
     * @param input.ownerId - The owner of the listings.
     * @param input.family - The family the cap is about.
     * @param input.exceptAccommodationId - A listing to leave out, when there is one.
     * @param input.tx - Optional transaction client.
     */
    async countUsingCap({
        ownerId,
        family,
        exceptAccommodationId,
        tx
    }: {
        readonly ownerId: string;
        readonly family: AccommodationFamily;
        readonly exceptAccommodationId?: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const db = this.getClient(tx);
        try {
            const [row] = await db
                .select({ total: count() })
                .from(accommodationUnits)
                .innerJoin(
                    accommodations,
                    eq(accommodations.id, accommodationUnits.accommodationId)
                )
                .where(this.usesCap({ db, ownerId, family, exceptAccommodationId }));
            return row?.total ?? 0;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'countUsingCap',
                { ownerId, family },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Lists the units that use the owner's caps, of both families, by the same rule as
     * {@link countUsingCap}. Ordered by id: who keeps a place is decided elsewhere.
     *
     * @param input.ownerId - The owner of the listings.
     * @param input.tx - Optional transaction client.
     */
    async findUsingCap({
        ownerId,
        tx
    }: {
        readonly ownerId: string;
        readonly tx?: DrizzleClient;
    }): Promise<
        (Pick<
            SelectAccommodationUnit,
            'id' | 'firstPublishedAt' | 'accommodationId' | 'unitGroupId'
        > & {
            readonly family: AccommodationFamily;
            readonly publicationStatus: string;
        })[]
    > {
        const db = this.getClient(tx);
        try {
            return await db
                .select({
                    id: accommodationUnits.id,
                    firstPublishedAt: accommodationUnits.firstPublishedAt,
                    accommodationId: accommodationUnits.accommodationId,
                    unitGroupId: accommodationUnits.unitGroupId,
                    family: accommodations.family,
                    publicationStatus: accommodations.publicationStatus
                })
                .from(accommodationUnits)
                .innerJoin(
                    accommodations,
                    eq(accommodations.id, accommodationUnits.accommodationId)
                )
                .where(this.usesCap({ db, ownerId }))
                .orderBy(asc(accommodationUnits.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findUsingCap',
                { ownerId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Counts the units the daily reconciler compares with the caps, per family, over the listings
     * that take part in the distribution of the cap: published, hidden by billing, or archived from
     * a status that may come back.
     *
     * @param input.ownerId - The owner of the listings.
     * @param input.tx - Optional transaction client.
     */
    async summarizeCoverage({
        ownerId,
        tx
    }: {
        readonly ownerId: string;
        readonly tx?: DrizzleClient;
    }): Promise<
        readonly {
            readonly family: AccommodationFamily;
            /** `PUBLISHED` units, whether guests see them or not. */
            readonly published: number;
            readonly stored: number;
            /** Hidden or archived listings with a unit that may come back. */
            readonly hiddenListings: number;
        }[]
    > {
        const db = this.getClient(tx);
        try {
            const hidden = sql`${accommodations.publicationStatus} <> 'PUBLISHED'`;
            return await db
                .select({
                    family: accommodations.family,
                    published: sql<number>`count(*) FILTER (WHERE ${accommodationUnits.status} = 'PUBLISHED')::int`,
                    stored: sql<number>`count(*) FILTER (WHERE ${accommodationUnits.status} = 'STORED')::int`,
                    hiddenListings: sql<number>`count(DISTINCT ${accommodations.id}) FILTER (WHERE ${hidden})::int`
                })
                .from(accommodationUnits)
                .innerJoin(
                    accommodations,
                    eq(accommodations.id, accommodationUnits.accommodationId)
                )
                .where(
                    and(
                        eq(accommodations.ownerId, ownerId),
                        ne(accommodations.family, 'SINGLE'),
                        isNull(accommodations.deletedAt),
                        isNull(accommodationUnits.deletedAt),
                        inArray(accommodationUnits.status, ['PUBLISHED', 'STORED']),
                        or(
                            inArray(accommodations.publicationStatus, [
                                'PUBLISHED',
                                'UNPUBLISHED_BY_BILLING'
                            ]),
                            and(
                                eq(accommodations.publicationStatus, 'ARCHIVED'),
                                this.mayComeBack()
                            )
                        )
                    )
                )
                .groupBy(accommodations.family);
        } catch (error) {
            throw new DbError(
                this.entityName,
                'summarizeCoverage',
                { ownerId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /** The archive of the joined listing came from a status that lets it return. */
    private mayComeBack() {
        return hasRestorableArchiveOrigin({
            entityType: 'accommodation',
            entityId: sql`${accommodations.id}::text`
        });
    }

    /** Which units use the owner's cap: the only place that decides it. The web repeats it to explain the count (`resolvePlanUse`). */
    private usesCap({
        db,
        ownerId,
        family,
        exceptAccommodationId
    }: {
        readonly db: DrizzleClient;
        readonly ownerId: string;
        readonly family?: AccommodationFamily;
        readonly exceptAccommodationId?: string;
    }) {
        const operative = alias(accommodationUnits, 'operative_unit');
        const hasOperative = exists(
            db
                .select({ one: sql`1` })
                .from(operative)
                .where(
                    and(
                        eq(operative.accommodationId, accommodations.id),
                        isNull(operative.deletedAt),
                        eq(operative.status, 'PUBLISHED'),
                        eq(operative.outOfService, false)
                    )
                )
        );
        return and(
            eq(accommodations.ownerId, ownerId),
            family === undefined ? undefined : eq(accommodations.family, family),
            exceptAccommodationId === undefined
                ? undefined
                : ne(accommodations.id, exceptAccommodationId),
            isNull(accommodations.deletedAt),
            isNull(accommodationUnits.deletedAt),
            eq(accommodationUnits.status, 'PUBLISHED'),
            or(
                eq(accommodations.publicationStatus, 'PUBLISHED'),
                and(
                    or(
                        eq(accommodations.publicationStatus, 'UNPUBLISHED_BY_BILLING'),
                        and(eq(accommodations.publicationStatus, 'ARCHIVED'), this.mayComeBack())
                    ),
                    not(hasOperative)
                )
            )
        );
    }

    /**
     * Writes the status of live units, with the two dates that follow it: `storedAt` is set only
     * in `STORED`, and `firstPublishedAt` is written the first time a unit is published and stays.
     *
     * @param input.unitIds - The units.
     * @param input.status - The new status.
     * @param input.at - The instant of the change.
     * @param input.tx - The transaction that locked the units.
     */
    async setStatuses({
        unitIds,
        status,
        at,
        tx
    }: {
        readonly unitIds: readonly string[];
        readonly status: UnitStatus;
        readonly at: Date;
        readonly tx: DrizzleClient;
    }): Promise<void> {
        try {
            await tx
                .update(accommodationUnits)
                .set({
                    status,
                    storedAt: status === 'STORED' ? at : null,
                    updatedAt: at,
                    ...(status === 'PUBLISHED'
                        ? {
                              firstPublishedAt: sql`COALESCE(${accommodationUnits.firstPublishedAt}, ${at.toISOString()}::timestamptz)`
                          }
                        : {})
                })
                .where(
                    and(
                        inArray(accommodationUnits.id, [...unitIds]),
                        isNull(accommodationUnits.deletedAt)
                    )
                );
        } catch (error) {
            throw new DbError(
                this.entityName,
                'setStatuses',
                { count: unitIds.length, status },
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}

/** Singleton instance of AccommodationUnitModel for use across the application. */
export const accommodationUnitModel = new AccommodationUnitModel();
