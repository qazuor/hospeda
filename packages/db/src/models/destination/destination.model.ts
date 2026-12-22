import type {
    Destination,
    DestinationType,
    DestinationWithAttractionNames,
    I18nText,
    PointOfInterestDestinationRelationEnum,
    PointOfInterestTypeEnum
} from '@repo/schemas';
import {
    type AnyColumn,
    and,
    asc,
    count,
    desc,
    eq,
    inArray,
    isNull,
    like,
    lte,
    ne,
    or,
    type SQL,
    sql
} from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { attractions } from '../../schemas/destination/attraction.dbschema.ts';
import { destinations } from '../../schemas/destination/destination.dbschema.ts';
import { poiCategories } from '../../schemas/destination/poi-category.dbschema.ts';
import { pointsOfInterest } from '../../schemas/destination/point-of-interest.dbschema.ts';
import { rDestinationAttraction } from '../../schemas/destination/r_destination_attraction.dbschema.ts';
import { rDestinationPointOfInterest } from '../../schemas/destination/r_destination_point_of_interest.dbschema.ts';
import { rPoiCategory } from '../../schemas/destination/r_poi_category.dbschema.ts';
import { userBookmarks } from '../../schemas/user/user_bookmark.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { buildWhereClause, safeIlike } from '../../utils/drizzle-helpers.ts';
import { DbError } from '../../utils/error.ts';
import {
    buildCoordinatesNotNullClause,
    buildDistanceOrderByExpr,
    buildJsonbCoordinateExprs,
    buildWithinRadiusClause
} from '../../utils/geo.ts';
import { logError, logQuery } from '../../utils/logger.ts';
import { warnUnknownRelationKeys } from '../../utils/relations-validator.ts';
import { buildPublicDestinationCondition } from './destination-subtree.ts';

/**
 * Fixed radius, in kilometers, used to resolve "nearby destinations" for the
 * AI search chat geo-expansion follow-up (HOS-111 T-011, spec OQ-2 —
 * RESOLVED: fixed radius, no UI control). 50 km from Colón covers Pueblo
 * Liebig, San José, and Concepción del Uruguay (the owner's worked example).
 */
export const NEARBY_DESTINATION_RADIUS_KM = 50;

/**
 * Number of nearest destinations returned as a fallback when the fixed-radius
 * query yields zero rows, so a "destinos cercanos" follow-up never comes back
 * empty (HOS-111 T-011, OQ-2).
 */
export const NEARBY_DESTINATION_FALLBACK_COUNT = 5;

/**
 * Hard cap on the number of destinations returned by the radius pass, even
 * when many fall inside the radius. Keeps the "nearby" result set small
 * enough to be useful in a chat reply / filter chips list.
 */
export const NEARBY_DESTINATION_MAX_RESULTS = 10;

/**
 * Synthetic sort field name that orders destinations by the number of active
 * (non-deleted) bookmarks pointing at them. Implemented as a correlated
 * subquery against `user_bookmarks` filtered by `entity_type = 'DESTINATION'`
 * and `deleted_at IS NULL`. SPEC-098 T-052c (mirrors the accommodation/event
 * implementations from T-052/T-052a).
 *
 * Performance depends on the compound index `idx_user_bookmarks_entity_active`
 * on `(entity_id, entity_type, deleted_at)` (see SPEC-098 T-008 and the
 * `0019_user_bookmarks_entity_active_index.sql` manual migration).
 */
const MOST_SAVED_SORT_FIELD = 'mostSaved';

/**
 * Build the correlated subquery used as the ORDER BY expression for the
 * `mostSaved` synthetic sort. NULL counts (i.e. no active bookmarks) are
 * folded to zero by `COUNT(*)`, so no `NULLS LAST` clause is required.
 */
function buildMostSavedOrderExpr(order: 'asc' | 'desc'): SQL {
    const direction = order === 'desc' ? sql`DESC` : sql`ASC`;
    return sql`(
        SELECT COUNT(*) FROM ${userBookmarks}
        WHERE ${userBookmarks.entityId} = ${destinations.id}
          AND ${userBookmarks.entityType} = 'DESTINATION'
          AND ${userBookmarks.deletedAt} IS NULL
    ) ${direction}`;
}

export class DestinationModel extends BaseModelImpl<Destination> {
    protected table = destinations;
    public entityName = 'destinations';

    protected override readonly validRelationKeys = [
        'parent',
        'children',
        'accommodations',
        'reviews',
        'tags',
        'attractions',
        'faqs',
        'createdBy',
        'updatedBy',
        'deletedBy'
    ] as const;

    /**
     * The `media` column stores structured image metadata as JSONB.
     * Opting in here ensures that a partial media patch does not overwrite
     * sibling keys written by a concurrent request (GAP-078-186, GAP-078-198).
     */
    protected override readonly mergeableJsonbColumns = ['media'] as const;

    protected getTableName(): string {
        return 'destinations';
    }

    /**
     * Overrides {@link BaseModelImpl.findAll} to:
     *
     * 1. Support the synthetic `mostSaved` sort field. When
     *    `options.sortBy === 'mostSaved'`, the query orders rows by the count of
     *    active bookmarks via a correlated subquery on `user_bookmarks`
     *    (entity_type='DESTINATION' AND deleted_at IS NULL), with a stable
     *    `id DESC` tiebreaker so pagination stays deterministic.
     *    SPEC-098 T-052c — mirrors the accommodation/event `mostSaved` mechanism.
     *
     * 2. Apply a destination-specific default ordering when no explicit `sortBy`
     *    is provided: featured destinations first (`is_featured DESC`), then
     *    alphabetical by name (case-insensitive). This makes every consumer of
     *    the destinations list — public listings, hero search picker, accommodation
     *    create form selector, admin tables — share the same baseline order
     *    without each call site having to re-sort client-side.
     *
     * All other explicit sort fields delegate to the base implementation unchanged.
     */
    override async findAll(
        where: Record<string, unknown>,
        options?: { page?: number; pageSize?: number; sortBy?: string; sortOrder?: 'asc' | 'desc' },
        additionalConditions?: SQL[],
        tx?: DrizzleClient
    ): Promise<{ items: Destination[]; total: number }> {
        if (options?.sortBy && options.sortBy !== MOST_SAVED_SORT_FIELD) {
            return super.findAll(where, options, additionalConditions, tx);
        }

        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        const page = options?.page ?? 1;
        const pageSize = options?.pageSize ?? 10;
        const isMostSaved = options?.sortBy === MOST_SAVED_SORT_FIELD;
        const sortOrder: 'asc' | 'desc' = options?.sortOrder ?? (isMostSaved ? 'desc' : 'asc');
        const offset = (page - 1) * pageSize;

        const logContext = {
            where: safeWhere,
            page,
            pageSize,
            sortBy: options?.sortBy ?? 'default'
        };

        try {
            const baseWhereClause = buildWhereClause(safeWhere, this.table);

            const allConditions: SQL[] = [];
            if (baseWhereClause) allConditions.push(baseWhereClause);
            if (additionalConditions && additionalConditions.length > 0) {
                allConditions.push(...additionalConditions);
            }

            const finalWhereClause =
                allConditions.length === 0
                    ? undefined
                    : allConditions.length === 1
                      ? allConditions[0]
                      : and(...allConditions);

            // Default: featured first, then alphabetical by name (case-insensitive).
            // `mostSaved`: bookmark-count subquery + stable `id DESC` tiebreaker.
            const orderByExprs: SQL[] = isMostSaved
                ? [buildMostSavedOrderExpr(sortOrder), desc(destinations.id)]
                : [desc(destinations.isFeatured), sql`LOWER(${destinations.name}) ASC`];

            const itemsQuery = db
                .select()
                .from(this.table)
                .where(finalWhereClause)
                .orderBy(...orderByExprs)
                .limit(pageSize)
                .offset(offset);

            const [items, total] = await Promise.all([
                itemsQuery,
                this.count(safeWhere, { additionalConditions, tx })
            ]);

            // DRIZZLE-LIMITATION: relational query result widens nullable JSONB columns vs the entity type; the projection above already returns the canonical shape.
            const result = { items: items as unknown as Destination[], total };
            try {
                logQuery(this.entityName, 'findAll', logContext, result);
            } catch {}
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findAll', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findAll', logContext, err.message);
        }
    }

    /**
     * Finds a destination with specified relations populated.
     * @param where - The filter object
     * @param relations - The relations to include (e.g., { accommodations: true })
     * @returns Promise resolving to the destination with relations or null if not found
     */
    async findWithRelations(
        where: Record<string, unknown>,
        relations: Record<string, boolean | Record<string, unknown>>,
        tx?: DrizzleClient
    ): Promise<Destination | null> {
        warnUnknownRelationKeys(relations, this.validRelationKeys, this.entityName);
        try {
            // Dynamically build the 'with' object
            const withObj: Record<string, boolean> = {};
            for (const key of [
                'accommodations',
                'reviews',
                'tags',
                'attractions',
                'faqs',
                'createdBy',
                'updatedBy',
                'deletedBy'
            ]) {
                if (relations[key]) withObj[key] = true;
            }
            if (Object.keys(withObj).length > 0) {
                const db = this.getClient(tx);
                // Build the final `with` config: if `faqs` was requested, apply
                // display_order ASC NULLS LAST, created_at ASC ordering (SPEC-177 T-012).
                // biome-ignore lint/suspicious/noExplicitAny: Drizzle relational orderBy callback fields type is inferred at runtime; we use `any` solely for the config object shape
                const withConfig: Record<string, any> = { ...withObj };
                if (withObj.faqs) {
                    withConfig.faqs = {
                        where: (
                            fields: { deletedAt: AnyColumn },
                            { isNull }: { isNull: (col: AnyColumn) => unknown }
                        ) => isNull(fields.deletedAt),
                        orderBy: (fields: { displayOrder: AnyColumn; createdAt: AnyColumn }) => [
                            sql`${fields.displayOrder} ASC NULLS LAST`,
                            asc(fields.createdAt)
                        ]
                    };
                }
                const result = await db.query.destinations.findFirst({
                    where: (fields, { eq }) => eq(fields.id, where.id as string),
                    with: withConfig
                });
                logQuery(this.entityName, 'findWithRelations', { where, relations }, result);
                // DRIZZLE-LIMITATION: findFirst with `with: { ...destination relations, audit users }` returns Drizzle's nested join shape; Destination entity uses domain-mapped relations and unbranded enum types.
                return result as unknown as Destination | null;
            }
            // Fallback to base findOne if there are no relations
            const result = await this.findOne(where, tx);
            logQuery(this.entityName, 'findWithRelations', { where, relations }, result);
            return result;
        } catch (error) {
            logError(this.entityName, 'findWithRelations', { where, relations }, error as Error);
            throw new DbError(
                this.entityName,
                'findWithRelations',
                { where, relations },
                (error as Error).message
            );
        }
    }

    /**
     * Finds all destinations related to a given attraction by attractionId.
     * Performs a join between destinations and r_destination_attraction to find
     * all destinations that are linked to the specified attraction.
     *
     * @param attractionId - The ID of the attraction to filter by
     * @param tx - Optional transaction client
     * @returns Promise resolving to an array of Destination
     * @throws DbError if the database query fails
     */
    async findAllByAttractionId(attractionId: string, tx?: DrizzleClient): Promise<Destination[]> {
        const db = this.getClient(tx);
        try {
            const results = await db
                .select({ destination: destinations })
                .from(destinations)
                .innerJoin(
                    rDestinationAttraction,
                    eq(rDestinationAttraction.destinationId, destinations.id)
                )
                .where(eq(rDestinationAttraction.attractionId, attractionId));
            const mapped = results.map((r) => r.destination);
            logQuery(this.entityName, 'findAllByAttractionId', { attractionId }, mapped);
            return mapped as Destination[];
        } catch (error) {
            logError(this.entityName, 'findAllByAttractionId', { attractionId }, error as Error);
            throw new DbError(
                this.entityName,
                'findAllByAttractionId',
                { attractionId },
                (error as Error).message
            );
        }
    }

    /**
     * Searches for destinations with attractions populated for list display.
     * @param params - Search parameters (filters, sort, pagination)
     * @returns Promise resolving to an object with items (including attraction names) and total count
     */
    async searchWithAttractions(
        params: {
            filters?: Record<string, unknown>;
            orderBy?: Record<string, 'asc' | 'desc'>;
            page?: number;
            pageSize?: number;
        },
        tx?: DrizzleClient
    ): Promise<{ items: DestinationWithAttractionNames[]; total: number }> {
        const db = this.getClient(tx);
        const { filters = {}, orderBy = { name: 'asc' }, page = 1, pageSize = 20 } = params;
        try {
            // Build Drizzle where clause from filters
            const whereClauses: SQL<unknown>[] = [];

            // Handle text search parameter 'q'
            if (filters.q && typeof filters.q === 'string') {
                const searchClauses = [safeIlike(destinations.name, filters.q)].filter(
                    (clause): clause is SQL<unknown> => clause !== undefined
                );

                if (searchClauses.length > 0) {
                    const orClause = or(...searchClauses);
                    if (orClause) {
                        whereClauses.push(orClause);
                    }
                }
            }

            // Handle other filters (simple equality)
            for (const [key, value] of Object.entries(filters).filter(([key]) => key !== 'q')) {
                const column = destinations[key as keyof typeof destinations];
                if (
                    value !== undefined &&
                    value !== null &&
                    column &&
                    typeof column === 'object' &&
                    'name' in column
                ) {
                    whereClauses.push(eq(column as AnyColumn, value));
                }
            }

            const where = whereClauses.length > 0 ? and(...whereClauses) : undefined;

            // Build order array using Drizzle's asc/desc
            const orderArr = Object.entries(orderBy).map(([field, dir]) => {
                const column = destinations[field as keyof typeof destinations] as AnyColumn;
                return dir === 'asc' ? asc(column) : desc(column);
            });

            const offset = (page - 1) * pageSize;

            // Get destinations first
            const destinationItems = await db
                .select()
                .from(destinations)
                .where(where)
                .orderBy(...orderArr)
                .limit(pageSize)
                .offset(offset);

            // Get attraction names for each destination
            const destinationsWithAttractions = await Promise.all(
                destinationItems.map(async (destination) => {
                    const attractionResults = await db
                        .select({ name: attractions.name })
                        .from(rDestinationAttraction)
                        .innerJoin(
                            attractions,
                            eq(rDestinationAttraction.attractionId, attractions.id)
                        )
                        .where(eq(rDestinationAttraction.destinationId, destination.id))
                        .orderBy(desc(attractions.displayWeight));

                    return {
                        ...destination,
                        attractionNames: attractionResults.map((a) => a.name)
                    };
                })
            );

            const totalResult = await db.select({ count: count() }).from(destinations).where(where);
            return {
                items: destinationsWithAttractions as DestinationWithAttractionNames[],
                total: Number(totalResult[0]?.count ?? 0)
            };
        } catch (error) {
            logError(this.entityName, 'searchWithAttractions', params, error as Error);
            throw new DbError(
                this.entityName,
                'searchWithAttractions',
                params,
                (error as Error).message
            );
        }
    }

    /**
     * Batch-loads attractions for a set of destination IDs in a single query.
     * @param destIds - Array of destination UUIDs
     * @returns Map of destinationId to array of { id, name, icon } attraction objects
     */
    async getAttractionsMap(
        destIds: readonly string[],
        tx?: DrizzleClient
    ): Promise<
        Map<
            string,
            Array<{
                readonly id: string;
                readonly slug: string;
                readonly name: string;
                readonly icon: string | null;
                readonly displayWeight: number;
            }>
        >
    > {
        if (destIds.length === 0) return new Map();
        const db = this.getClient(tx);
        try {
            const results = await db
                .select({
                    destinationId: rDestinationAttraction.destinationId,
                    id: attractions.id,
                    // `slug` is what lets a destination page link each attraction
                    // to its `/destinos/atraccion/{slug}/` landing. It rides the
                    // existing join, so it costs one more column, not a query.
                    slug: attractions.slug,
                    name: attractions.name,
                    icon: attractions.icon,
                    displayWeight: attractions.displayWeight
                })
                .from(rDestinationAttraction)
                .innerJoin(attractions, eq(rDestinationAttraction.attractionId, attractions.id))
                .where(inArray(rDestinationAttraction.destinationId, [...destIds]))
                .orderBy(desc(attractions.displayWeight));

            const map = new Map<
                string,
                Array<{
                    readonly id: string;
                    readonly slug: string;
                    readonly name: string;
                    readonly icon: string | null;
                    readonly displayWeight: number;
                }>
            >();
            for (const row of results) {
                const existing = map.get(row.destinationId) ?? [];
                existing.push({
                    id: row.id,
                    slug: row.slug,
                    name: row.name,
                    icon: row.icon,
                    displayWeight: row.displayWeight
                });
                map.set(row.destinationId, existing);
            }
            return map;
        } catch (error) {
            logError(this.entityName, 'getAttractionsMap', { destIds }, error as Error);
            throw new DbError(
                this.entityName,
                'getAttractionsMap',
                { destIds },
                (error as Error).message
            );
        }
    }

    /**
     * Batch-loads points of interest (POIs) for a set of destination IDs in a
     * single query, mirroring {@link getAttractionsMap}'s shape (HOS-113
     * Phase 4). Uses the `r_destination_point_of_interest` many-to-many join
     * table (HOS-113 OQ-1) — a single POI row can appear under more than one
     * destinationId in the returned map.
     *
     * `relation` (HOS-140) is a 3-value filter — `'PRIMARY'` (default, POIs
     * physically in the destination), `'NEARBY'` (cross-referenced from a
     * different destination), or `'ALL'` (both, unfiltered). Defaulting to
     * `'PRIMARY'` is a behavior-preserving no-op for every row seeded before
     * this spec shipped. The returned row shape always includes `relation`
     * so a caller that requests `'ALL'` can still distinguish the two kinds.
     *
     * Only ACTIVE, non-soft-deleted POIs are returned (HOS-146 review). Both
     * callers of this loader are public reads — the destination detail payload
     * (`DestinationService._withPointsOfInterest`) and the public
     * `/destinations/:id/points-of-interest` endpoint — so the gate holds the
     * same invariant `PointOfInterestService` establishes for its own public
     * reads (HOS-132). A DRAFT or soft-deleted POI must never surface on a
     * public surface just because it still has a join row.
     *
     * HOS-182: also LEFT JOINs `r_poi_category` (filtered to
     * `isPrimary = true` in the JOIN condition, not WHERE — a POI without a
     * primary category row must still be returned, just with
     * `primaryCategory: null`) and `poi_categories` (filtered to
     * ACTIVE/non-deleted, same JOIN-condition placement, mirroring the public
     * read gate already applied to `pointsOfInterest` above) to resolve each
     * POI's primary category. The partial unique index
     * `r_poi_category_primary_idx` guarantees at most one `isPrimary = true`
     * row per POI, so these LEFT JOINs cannot fan out a POI-destination row.
     * @param destIds - Array of destination UUIDs
     * @param tx - Optional transaction client
     * @param relation - Relation-kind filter, default `'PRIMARY'`.
     * @returns Map of destinationId to array of POI display objects, ordered
     * by `displayWeight` descending
     */
    async getPointsOfInterestMap(
        destIds: readonly string[],
        tx?: DrizzleClient,
        relation: 'PRIMARY' | 'NEARBY' | 'ALL' = 'PRIMARY'
    ): Promise<
        Map<
            string,
            Array<{
                readonly id: string;
                readonly slug: string;
                // HOS-138: nullable coordinates — a coordinate-less POI still
                // renders in the list; it just has no map pin (spec §6.2/§6.4).
                readonly lat: number | null;
                readonly long: number | null;
                readonly type: PointOfInterestTypeEnum;
                readonly nameI18n: I18nText | null;
                readonly description: string | null;
                readonly descriptionI18n: I18nText | null;
                readonly icon: string | null;
                readonly hasOwnPage: boolean;
                readonly isFeatured: boolean;
                readonly isBuiltin: boolean;
                readonly displayWeight: number;
                readonly relation: PointOfInterestDestinationRelationEnum;
                readonly primaryCategory: {
                    readonly slug: string;
                    readonly nameI18n: I18nText;
                } | null;
                // HOS-147: the POI's full category set (all r_poi_category
                // slugs), for the destination-page thematic filter. Always an
                // array (empty when the POI has no active categories).
                readonly categories: { slug: string }[];
            }>
        >
    > {
        if (destIds.length === 0) return new Map();
        const db = this.getClient(tx);
        try {
            const whereConditions = [
                inArray(rDestinationPointOfInterest.destinationId, [...destIds]),
                // Public-read gate (HOS-146 review, mirrors HOS-132): a POI that
                // is soft-deleted or not ACTIVE must never reach a public
                // response, even though its join row still exists.
                isNull(pointsOfInterest.deletedAt),
                eq(pointsOfInterest.lifecycleState, 'ACTIVE')
            ];
            if (relation !== 'ALL') {
                whereConditions.push(eq(rDestinationPointOfInterest.relation, relation));
            }

            const results = await db
                .select({
                    destinationId: rDestinationPointOfInterest.destinationId,
                    id: pointsOfInterest.id,
                    slug: pointsOfInterest.slug,
                    lat: pointsOfInterest.lat,
                    long: pointsOfInterest.long,
                    type: pointsOfInterest.type,
                    nameI18n: pointsOfInterest.nameI18n,
                    description: pointsOfInterest.description,
                    descriptionI18n: pointsOfInterest.descriptionI18n,
                    icon: pointsOfInterest.icon,
                    hasOwnPage: pointsOfInterest.hasOwnPage,
                    isFeatured: pointsOfInterest.isFeatured,
                    isBuiltin: pointsOfInterest.isBuiltin,
                    displayWeight: pointsOfInterest.displayWeight,
                    relation: rDestinationPointOfInterest.relation,
                    primaryCategorySlug: poiCategories.slug,
                    primaryCategoryNameI18n: poiCategories.nameI18n,
                    // HOS-147: the FULL set of the POI's categories (every
                    // r_poi_category row, not just the isPrimary one that the
                    // LEFT JOINs above project into primaryCategory), backing
                    // the destination-page thematic filter. A correlated
                    // json_agg subquery keeps this a single query with no
                    // fan-out — a second LEFT JOIN of all category rows would
                    // duplicate the POI row per category and break the
                    // one-row-per-POI grouping below. COALESCE to '[]' so a POI
                    // with no active categories yields an empty array, never
                    // null. Only ACTIVE, non-deleted categories are included,
                    // matching the primaryCategory JOIN gate.
                    categories: sql<
                        Array<{ slug: string }>
                    >`coalesce((select json_agg(json_build_object('slug', pc.slug) order by pc.display_weight asc, pc.slug asc) from r_poi_category rpc inner join poi_categories pc on pc.id = rpc.category_id and pc.deleted_at is null and pc.lifecycle_state = 'ACTIVE' where rpc.point_of_interest_id = ${pointsOfInterest.id}), '[]'::json)`
                })
                .from(rDestinationPointOfInterest)
                .innerJoin(
                    pointsOfInterest,
                    eq(rDestinationPointOfInterest.pointOfInterestId, pointsOfInterest.id)
                )
                .leftJoin(
                    rPoiCategory,
                    and(
                        eq(rPoiCategory.pointOfInterestId, pointsOfInterest.id),
                        eq(rPoiCategory.isPrimary, true)
                    )
                )
                .leftJoin(
                    poiCategories,
                    and(
                        eq(poiCategories.id, rPoiCategory.categoryId),
                        isNull(poiCategories.deletedAt),
                        eq(poiCategories.lifecycleState, 'ACTIVE')
                    )
                )
                .where(and(...whereConditions))
                .orderBy(desc(pointsOfInterest.displayWeight));

            const map = new Map<
                string,
                Array<{
                    readonly id: string;
                    readonly slug: string;
                    readonly lat: number | null;
                    readonly long: number | null;
                    readonly type: PointOfInterestTypeEnum;
                    readonly nameI18n: I18nText | null;
                    readonly description: string | null;
                    readonly descriptionI18n: I18nText | null;
                    readonly icon: string | null;
                    readonly hasOwnPage: boolean;
                    readonly isFeatured: boolean;
                    readonly isBuiltin: boolean;
                    readonly displayWeight: number;
                    readonly relation: PointOfInterestDestinationRelationEnum;
                    readonly primaryCategory: {
                        readonly slug: string;
                        readonly nameI18n: I18nText;
                    } | null;
                    readonly categories: { slug: string }[];
                }>
            >();
            for (const row of results) {
                const existing = map.get(row.destinationId) ?? [];
                existing.push({
                    id: row.id,
                    slug: row.slug,
                    lat: row.lat,
                    long: row.long,
                    type: row.type as PointOfInterestTypeEnum,
                    nameI18n: row.nameI18n,
                    description: row.description,
                    descriptionI18n: row.descriptionI18n,
                    icon: row.icon,
                    hasOwnPage: row.hasOwnPage,
                    isFeatured: row.isFeatured,
                    isBuiltin: row.isBuiltin,
                    displayWeight: row.displayWeight,
                    relation: row.relation as PointOfInterestDestinationRelationEnum,
                    primaryCategory: row.primaryCategorySlug
                        ? {
                              slug: row.primaryCategorySlug,
                              nameI18n: row.primaryCategoryNameI18n as I18nText
                          }
                        : null,
                    categories: (row.categories ?? []) as { slug: string }[]
                });
                map.set(row.destinationId, existing);
            }
            return map;
        } catch (error) {
            logError(this.entityName, 'getPointsOfInterestMap', { destIds }, error as Error);
            throw new DbError(
                this.entityName,
                'getPointsOfInterestMap',
                { destIds },
                (error as Error).message
            );
        }
    }

    /**
     * Searches for destinations with optional filters, sorting, and pagination.
     * @param params - Search parameters (filters, sort, pagination)
     * @returns Promise resolving to an object with items and total count
     */
    async search(
        params: {
            filters?: Record<string, unknown>;
            orderBy?: Record<string, 'asc' | 'desc'>;
            page?: number;
            pageSize?: number;
        },
        tx?: DrizzleClient
    ): Promise<{ items: Destination[]; total: number }> {
        const db = this.getClient(tx);
        const { filters = {}, orderBy = { name: 'asc' }, page = 1, pageSize = 20 } = params;
        try {
            // Build Drizzle where clause from filters
            const whereClauses: SQL<unknown>[] = [];

            // Handle text search parameter 'q'
            if (filters.q && typeof filters.q === 'string') {
                const searchClauses = [safeIlike(destinations.name, filters.q)].filter(
                    (clause): clause is SQL<unknown> => clause !== undefined
                );

                if (searchClauses.length > 0) {
                    const orClause = or(...searchClauses);
                    if (orClause) {
                        whereClauses.push(orClause);
                    }
                }
            }

            // Handle other filters (simple equality)
            for (const [key, value] of Object.entries(filters).filter(([key]) => key !== 'q')) {
                const column = destinations[key as keyof typeof destinations];
                if (
                    value !== undefined &&
                    value !== null &&
                    column &&
                    typeof column === 'object' &&
                    'name' in column
                ) {
                    whereClauses.push(eq(column as AnyColumn, value));
                }
            }

            const where = whereClauses.length > 0 ? and(...whereClauses) : undefined;

            // Build order array using Drizzle's asc/desc
            const orderArr = Object.entries(orderBy).map(([field, dir]) => {
                const column = destinations[field as keyof typeof destinations] as AnyColumn;
                return dir === 'asc' ? asc(column) : desc(column);
            });

            const offset = (page - 1) * pageSize;
            const items = await db
                .select()
                .from(destinations)
                .where(where)
                .orderBy(...orderArr)
                .limit(pageSize)
                .offset(offset);
            const totalResult = await db.select({ count: count() }).from(destinations).where(where);
            return { items: items as Destination[], total: Number(totalResult[0]?.count ?? 0) };
        } catch (error) {
            logError(this.entityName, 'search', params, error as Error);
            throw new DbError(this.entityName, 'search', params, (error as Error).message);
        }
    }

    // ========================================================================
    // HIERARCHY METHODS
    // ========================================================================

    /**
     * Finds direct children of a destination (one level below).
     * @param parentId - The ID of the parent destination
     * @param tx - Optional transaction client
     * @param options - `publicOnly` keeps only children the public can see
     *   (live, APPROVED + PUBLIC + ACTIVE, no hidden ancestor — HOS-3169).
     *   Public reads must pass it; admin reads leave it off.
     * @returns Promise resolving to an array of child destinations
     */
    async findChildren(
        parentId: string,
        tx?: DrizzleClient,
        options?: { readonly publicOnly?: boolean }
    ): Promise<Destination[]> {
        const db = this.getClient(tx);
        try {
            const whereClauses: SQL<unknown>[] = [
                eq(destinations.parentDestinationId, parentId),
                isNull(destinations.deletedAt)
            ];
            if (options?.publicOnly) {
                whereClauses.push(buildPublicDestinationCondition());
            }
            const results = await db
                .select()
                .from(destinations)
                .where(and(...whereClauses))
                .orderBy(asc(destinations.level), asc(destinations.name));
            logQuery(this.entityName, 'findChildren', { parentId }, results);
            return results as Destination[];
        } catch (error) {
            logError(this.entityName, 'findChildren', { parentId }, error as Error);
            throw new DbError(
                this.entityName,
                'findChildren',
                { parentId },
                (error as Error).message
            );
        }
    }

    /**
     * Finds all descendants of a destination using materialized pathIds.
     * @param destinationId - The ID of the ancestor destination
     * @param options - Optional filters: maxDepth (1-10), destinationType, and
     *   `publicOnly`, which keeps only descendants the public can see (live,
     *   APPROVED + PUBLIC + ACTIVE, no hidden ancestor — HOS-3169). Public reads
     *   must pass it; admin reads leave it off.
     * @returns Promise resolving to an array of descendant destinations ordered by level
     */
    async findDescendants(
        destinationId: string,
        options?: {
            maxDepth?: number;
            destinationType?: DestinationType;
            readonly publicOnly?: boolean;
        },
        tx?: DrizzleClient
    ): Promise<Destination[]> {
        const db = this.getClient(tx);
        try {
            const parent = await this.findOne({ id: destinationId }, tx);
            if (!parent) {
                return [];
            }

            const descendantPathPrefix = parent.pathIds
                ? `${parent.pathIds}/${parent.id}`
                : parent.id;

            const whereClauses: SQL<unknown>[] = [
                like(destinations.pathIds, `${descendantPathPrefix}%`),
                isNull(destinations.deletedAt)
            ];

            if (options?.maxDepth !== undefined) {
                whereClauses.push(lte(destinations.level, parent.level + options.maxDepth));
            }

            if (options?.destinationType) {
                whereClauses.push(eq(destinations.destinationType, options.destinationType));
            }

            if (options?.publicOnly) {
                whereClauses.push(buildPublicDestinationCondition());
            }

            const results = await db
                .select()
                .from(destinations)
                .where(and(...whereClauses))
                .orderBy(asc(destinations.level), asc(destinations.name));

            logQuery(this.entityName, 'findDescendants', { destinationId, options }, results);
            return results as Destination[];
        } catch (error) {
            logError(
                this.entityName,
                'findDescendants',
                { destinationId, options },
                error as Error
            );
            throw new DbError(
                this.entityName,
                'findDescendants',
                { destinationId, options },
                (error as Error).message
            );
        }
    }

    /**
     * Finds all ancestors of a destination using pathIds.
     * Returns ancestors ordered from root (level 0) to immediate parent.
     * @param destinationId - The ID of the destination
     * @returns Promise resolving to an array of ancestor destinations
     */
    async findAncestors(destinationId: string, tx?: DrizzleClient): Promise<Destination[]> {
        const db = this.getClient(tx);
        try {
            const destination = await this.findOne({ id: destinationId }, tx);
            if (!destination || !destination.pathIds) {
                return [];
            }

            const ancestorIds = destination.pathIds.split('/').filter(Boolean);
            if (ancestorIds.length === 0) {
                return [];
            }

            const results = await db
                .select()
                .from(destinations)
                .where(and(inArray(destinations.id, ancestorIds), isNull(destinations.deletedAt)))
                .orderBy(asc(destinations.level));

            logQuery(this.entityName, 'findAncestors', { destinationId }, results);
            return results as Destination[];
        } catch (error) {
            logError(this.entityName, 'findAncestors', { destinationId }, error as Error);
            throw new DbError(
                this.entityName,
                'findAncestors',
                { destinationId },
                (error as Error).message
            );
        }
    }

    /**
     * Finds destinations geographically near an anchor destination (HOS-111
     * T-011 — "nearby destinations" for the AI search chat geo-expansion
     * follow-up, e.g. "y en destinos cercanos").
     *
     * Two-pass strategy (spec OQ-2, RESOLVED):
     * 1. **Radius pass**: destinations with coordinates within `radiusKm` of
     *    the anchor (default {@link NEARBY_DESTINATION_RADIUS_KM} = 50 km),
     *    ordered nearest-first, capped at {@link NEARBY_DESTINATION_MAX_RESULTS}.
     * 2. **Fallback pass**: when the radius pass returns ZERO rows, falls
     *    back to the `fallbackCount` nearest destinations regardless of
     *    radius (default {@link NEARBY_DESTINATION_FALLBACK_COUNT}), so a
     *    "destinos cercanos" follow-up never comes back empty.
     *
     * Both passes are guarded by an explicit `coordinates IS NOT NULL` clause
     * (R-1 — coordinates are optional on `destinations`; a row lacking them
     * is excluded rather than silently ranking via NULL-propagation) and by
     * `buildPublicDestinationCondition` (HOS-3188): a destination in
     * moderation, hidden, draft, inactive, deleted, or under a hidden
     * ancestor is never suggested. The anchor
     * itself is always excluded from its own "nearby" set.
     *
     * Returns an empty array (not an error) when the anchor destination does
     * not exist or has no coordinates — there is nothing to compute distance
     * from.
     *
     * @param params - Receive-object.
     * @param params.destinationId - The anchor destination's UUID.
     * @param params.radiusKm - Override for the fixed radius (km). Defaults
     *   to {@link NEARBY_DESTINATION_RADIUS_KM}.
     * @param params.fallbackCount - Override for the fallback N-nearest
     *   count. Defaults to {@link NEARBY_DESTINATION_FALLBACK_COUNT}.
     * @param tx - Optional transaction client.
     * @returns Promise resolving to nearby destinations, nearest-first.
     */
    async findNearby(
        params: {
            readonly destinationId: string;
            readonly radiusKm?: number;
            readonly fallbackCount?: number;
        },
        tx?: DrizzleClient
    ): Promise<Destination[]> {
        const radiusKm = params.radiusKm ?? NEARBY_DESTINATION_RADIUS_KM;
        const fallbackCount = params.fallbackCount ?? NEARBY_DESTINATION_FALLBACK_COUNT;

        try {
            const anchor = await this.findOne({ id: params.destinationId }, tx);
            const anchorCoordinates = anchor?.location?.coordinates;
            if (!anchor || !anchorCoordinates) {
                logQuery(
                    this.entityName,
                    'findNearby',
                    { destinationId: params.destinationId },
                    []
                );
                return [];
            }

            const anchorLat = Number(anchorCoordinates.lat);
            const anchorLong = Number(anchorCoordinates.long);
            if (Number.isNaN(anchorLat) || Number.isNaN(anchorLong)) {
                return [];
            }

            const db = this.getClient(tx);
            const { latExpr, longExpr } = buildJsonbCoordinateExprs(destinations.location);
            const baseWhereClauses: SQL<unknown>[] = [
                // HOS-3188: the same public predicate as every other public
                // destination read (HOS-3169). Not approved, not public, not
                // active, deleted, or under a hidden ancestor: never suggested.
                buildPublicDestinationCondition(),
                ne(destinations.id, params.destinationId),
                buildCoordinatesNotNullClause(destinations.location)
            ];
            const distanceOrderBy = buildDistanceOrderByExpr({
                latCol: latExpr,
                longCol: longExpr,
                lat: anchorLat,
                long: anchorLong,
                order: 'asc'
            });

            const radiusClause = buildWithinRadiusClause({
                latCol: latExpr,
                longCol: longExpr,
                lat: anchorLat,
                long: anchorLong,
                radiusKm
            });

            const radiusResults = await db
                .select()
                .from(destinations)
                .where(and(...baseWhereClauses, radiusClause))
                .orderBy(distanceOrderBy)
                .limit(NEARBY_DESTINATION_MAX_RESULTS);

            if (radiusResults.length > 0) {
                logQuery(
                    this.entityName,
                    'findNearby',
                    { destinationId: params.destinationId, radiusKm, strategy: 'radius' },
                    radiusResults
                );
                return radiusResults as Destination[];
            }

            // Fallback: N nearest destinations regardless of radius — a
            // "destinos cercanos" follow-up must never come back empty.
            const fallbackResults = await db
                .select()
                .from(destinations)
                .where(and(...baseWhereClauses))
                .orderBy(distanceOrderBy)
                .limit(fallbackCount);

            logQuery(
                this.entityName,
                'findNearby',
                { destinationId: params.destinationId, radiusKm, strategy: 'fallback' },
                fallbackResults
            );
            return fallbackResults as Destination[];
        } catch (error) {
            logError(
                this.entityName,
                'findNearby',
                { destinationId: params.destinationId },
                error as Error
            );
            throw new DbError(
                this.entityName,
                'findNearby',
                { destinationId: params.destinationId },
                (error as Error).message
            );
        }
    }

    /**
     * Finds a destination by its materialized path.
     *
     * By default soft-deleted rows are excluded (the historical behaviour).
     * Callers that need to enforce visibility/GONE semantics at the service
     * layer (e.g. `DestinationService.getByPath`, which routes the row through
     * `checkCanViewDestination` to emit 410 for soft-deleted PUBLIC
     * destinations reached by path) pass `includeDeleted = true` so the
     * `deleted_at IS NULL` filter is not applied here.
     *
     * @param path - The materialized path (e.g., '/argentina/entre-rios/concepcion-del-uruguay')
     * @param tx - Optional transaction client
     * @param includeDeleted - When true, do not filter out soft-deleted rows. Defaults to false.
     * @returns Promise resolving to the destination or null
     */
    async findByPath(
        path: string,
        tx?: DrizzleClient,
        includeDeleted = false
    ): Promise<Destination | null> {
        const db = this.getClient(tx);
        try {
            const conditions = [eq(destinations.path, path)];
            if (!includeDeleted) {
                conditions.push(isNull(destinations.deletedAt));
            }
            const results = await db
                .select()
                .from(destinations)
                .where(and(...conditions))
                .limit(1);

            const result = results[0] ?? null;
            logQuery(this.entityName, 'findByPath', { path }, result);
            return result as Destination | null;
        } catch (error) {
            logError(this.entityName, 'findByPath', { path }, error as Error);
            throw new DbError(this.entityName, 'findByPath', { path }, (error as Error).message);
        }
    }

    /**
     * Checks if a destination is a descendant of another destination.
     * Used for cycle detection during reparenting.
     * @param potentialDescendantId - ID of the potential descendant
     * @param ancestorId - ID of the potential ancestor
     * @returns Promise resolving to true if it is a descendant
     */
    async isDescendant(
        potentialDescendantId: string,
        ancestorId: string,
        tx?: DrizzleClient
    ): Promise<boolean> {
        try {
            const descendant = await this.findOne({ id: potentialDescendantId }, tx);
            if (!descendant || !descendant.pathIds) {
                return false;
            }
            const ancestorIds = descendant.pathIds.split('/').filter(Boolean);
            return ancestorIds.includes(ancestorId);
        } catch (error) {
            logError(
                this.entityName,
                'isDescendant',
                { potentialDescendantId, ancestorId },
                error as Error
            );
            throw new DbError(
                this.entityName,
                'isDescendant',
                { potentialDescendantId, ancestorId },
                (error as Error).message
            );
        }
    }

    /**
     * Updates the path of all descendants when a destination is reparented or its slug changes.
     * Uses a single batch UPDATE with SQL REPLACE to atomically update all descendant paths.
     * @param parentId - The ID of the parent whose descendants need updating
     * @param oldPath - The old path prefix to replace
     * @param newPath - The new path prefix
     * @param tx - Optional transaction client for transactional consistency
     */
    async updateDescendantPaths(
        parentId: string,
        oldPath: string,
        newPath: string,
        tx?: DrizzleClient
    ): Promise<void> {
        const db = this.getClient(tx);
        try {
            // Single batch UPDATE: replace the old path prefix with the new one
            // for all descendants whose path starts with the old path followed by '/'
            const oldPrefix = `${oldPath}/`;
            const newPrefix = `${newPath}/`;

            await db.execute(
                sql`UPDATE destinations
                    SET path = ${newPrefix} || SUBSTRING(path FROM ${oldPrefix.length + 1}),
                        updated_at = NOW()
                    WHERE path LIKE ${`${oldPrefix}%`}`
            );

            logQuery(
                this.entityName,
                'updateDescendantPaths',
                { parentId, oldPath, newPath },
                null
            );
        } catch (error) {
            logError(
                this.entityName,
                'updateDescendantPaths',
                { parentId, oldPath, newPath },
                error as Error
            );
            throw new DbError(
                this.entityName,
                'updateDescendantPaths',
                { parentId, oldPath, newPath },
                (error as Error).message
            );
        }
    }

    // ========================================================================
    // SEARCH AND COUNT METHODS
    // ========================================================================

    /**
     * Counts destinations matching the provided filters.
     * @param params - Object with filters
     * @returns Promise resolving to an object with the count
     */
    async countByFilters(
        params: { filters?: Record<string, unknown> },
        tx?: DrizzleClient
    ): Promise<{
        count: number;
    }> {
        const db = this.getClient(tx);
        const { filters = {} } = params;
        try {
            // Build Drizzle where clause from filters
            const whereClauses: SQL<unknown>[] = [];

            // Handle text search parameter 'q'
            if (filters.q && typeof filters.q === 'string') {
                const searchClauses = [safeIlike(destinations.name, filters.q)].filter(
                    (clause): clause is SQL<unknown> => clause !== undefined
                );

                if (searchClauses.length > 0) {
                    const orClause = or(...searchClauses);
                    if (orClause) {
                        whereClauses.push(orClause);
                    }
                }
            }

            // Handle other filters (simple equality)
            for (const [key, value] of Object.entries(filters).filter(([key]) => key !== 'q')) {
                const column = destinations[key as keyof typeof destinations];
                if (
                    value !== undefined &&
                    value !== null &&
                    column &&
                    typeof column === 'object' &&
                    'name' in column
                ) {
                    whereClauses.push(eq(column as AnyColumn, value));
                }
            }

            const where = whereClauses.length > 0 ? and(...whereClauses) : undefined;
            const totalResult = await db.select({ count: count() }).from(destinations).where(where);
            return { count: Number(totalResult[0]?.count ?? 0) };
        } catch (error) {
            logError(this.entityName, 'countByFilters', params, error as Error);
            throw new DbError(this.entityName, 'countByFilters', params, (error as Error).message);
        }
    }
}

/** Singleton instance of DestinationModel for use across the application. */
export const destinationModel = new DestinationModel();
