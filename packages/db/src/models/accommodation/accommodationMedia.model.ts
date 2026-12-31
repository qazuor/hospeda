import type { AccommodationMedia } from '@repo/schemas';
import { and, asc, count, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { accommodationMedia } from '../../schemas/accommodation/accommodation_media.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';
import { listingMediaShownConditions } from '../listing/listing-media-shown.ts';

/**
 * Whose photos a read returns (HOS-55):
 * - `'listing'`: the general gallery. Includes the photos of the common areas, which count
 *   as general, and never the ones of a unit group.
 * - `{ unitGroupId }`: the photos of that unit group only.
 * - `'all'`: every photo of the accommodation.
 */
export type AccommodationMediaOwner = 'listing' | { readonly unitGroupId: string } | 'all';

/** The conditions that keep only the photos of `owner`. The one place this rule is written. */
function ownerConditions({ owner }: { readonly owner: AccommodationMediaOwner }): readonly SQL[] {
    if (owner === 'all') return [];
    if (owner === 'listing') return [isNull(accommodationMedia.unitGroupId)];
    return [eq(accommodationMedia.unitGroupId, owner.unitGroupId)];
}

/**
 * Input type for `findByAccommodation` — groups optional filters into a single
 * RO-RO parameter object (Receive Object, Return Object pattern).
 */
interface FindByAccommodationInput {
    /** The accommodation UUID to load media for. */
    accommodationId: string;
    /** Whose photos to return. */
    owner: AccommodationMediaOwner;
    /**
     * Filter by visibility state.
     * - `'visible'`  — active gallery photos (and the featured image).
     * - `'archived'` — photos moved out of the gallery on a plan downgrade.
     * - omit to return all states (both visible and archived).
     */
    state?: 'visible' | 'archived';
    /**
     * Filter by featured flag.
     * - `false` — gallery photos ONLY, excluding the featured image. This is the
     *   count the per-entity gallery cap and the per-plan photo limit are measured
     *   against (HOS-791): the featured image does not occupy a gallery slot.
     * - `true`  — the featured image only.
     * - omit to return both.
     */
    isFeatured?: boolean;
    /** Pagination: 1-based page number. Defaults to 1. */
    page?: number;
    /** Pagination: maximum rows per page. Defaults to 50. */
    pageSize?: number;
    /** Optional transaction client. */
    tx?: DrizzleClient;
}

/**
 * Input type for `findFeatured`.
 */
interface FindFeaturedInput {
    /** The accommodation UUID whose featured image is requested. */
    accommodationId: string;
    /** Only the listing has a cover: a photo of a unit group is never featured. */
    owner: 'listing';
    /** Optional transaction client. */
    tx?: DrizzleClient;
}

/**
 * Input type for `findByAccommodations` (batch read).
 */
interface FindByAccommodationsInput {
    /** The accommodation UUIDs to load media for (one query, grouped by id). */
    accommodationIds: readonly string[];
    /** Whose photos to return. */
    owner: AccommodationMediaOwner;
    /**
     * Optional state filter ('visible' | 'archived'). Omit to return all states.
     */
    state?: 'visible' | 'archived';
    /**
     * Optional featured filter. Pass `false` to return gallery rows only,
     * excluding each accommodation's featured image (HOS-791).
     */
    isFeatured?: boolean;
    /** Optional transaction client. */
    tx?: DrizzleClient;
}

/**
 * Model for accommodation media (gallery photos).
 *
 * Provides the canonical query surface for reading the `accommodation_media` table.
 * All write operations (create, update, soft-delete, restore) are inherited from
 * `BaseModelImpl` — do not re-implement them here.
 *
 * Key points for callers:
 * - Every finder excludes soft-deleted rows and rows marked for remote deletion
 *   (PB12, AC:V6:30) through `listingMediaShownConditions`.
 * - Every finder takes an `owner`: photos of a unit group share this table and must not
 *   reach a read of the listing (HOS-55, AC-3.4).
 * - Gallery ordering is by `sort_order ASC` (not insertion time).
 * - The singleton `accommodationMediaModel` should be used instead of instantiating
 *   this class directly, unless a custom Drizzle client is required.
 *
 * @see packages/db/src/schemas/accommodation/accommodation_media.dbschema.ts — schema +
 *   column docs (D1/D2/D3 decisions).
 * @see packages/db/src/migrations/extras/ — T-003 partial-unique index on `is_featured`
 *   and CHECK constraint enforcing `is_featured ⇒ NOT archived`.
 */
export class AccommodationMediaModel extends BaseModelImpl<AccommodationMedia> {
    protected table = accommodationMedia;
    public entityName = 'accommodationMedia';

    /** Drizzle relational query key — must match the table export name. */
    protected getTableName(): string {
        return 'accommodationMedia';
    }

    /**
     * Returns the registered relation keys so `findOneWithRelations` /
     * `findAllWithRelations` can warn on unknown keys.
     */
    protected override readonly validRelationKeys = ['accommodation'] as const;

    // -------------------------------------------------------------------------
    // Accommodation-media-specific finders
    // -------------------------------------------------------------------------

    /**
     * Lists all non-deleted media rows for a given accommodation, ordered by
     * `sort_order ASC`.
     *
     * This is the canonical gallery-read query used by public and admin consumers.
     * Pass `state: 'visible'` to get the active gallery, `state: 'archived'` to
     * get archived photos for restore operations, or omit `state` to return all.
     *
     * Pagination is mandatory (inherited `BaseModelImpl.findAll` cap applies — max
     * 200 rows per page). For an accommodation that has never exceeded ~200 photos
     * the default `pageSize: 50` is sufficient for a single-page load.
     *
     * @param input.accommodationId - UUID of the parent accommodation.
     * @param input.owner           - Whose photos: the listing's, one unit group's, or all.
     * @param input.state           - Optional state filter ('visible' | 'archived').
     * @param input.isFeatured      - Optional featured filter. Pass `false` to count
     *                                gallery photos only, excluding the featured image (HOS-791).
     * @param input.page            - 1-based page number (default 1).
     * @param input.pageSize        - Rows per page (default 50, max 200 via BaseModel).
     * @param input.tx              - Optional transaction client.
     * @returns Paginated list of media rows + total count.
     */
    async findByAccommodation(
        input: FindByAccommodationInput
    ): Promise<{ items: AccommodationMedia[]; total: number }> {
        const { accommodationId, owner, state, isFeatured, page = 1, pageSize = 50, tx } = input;
        const db = this.getClient(tx);
        const logContext = { accommodationId, owner, state, isFeatured, page, pageSize };

        try {
            const conditions = [
                eq(accommodationMedia.accommodationId, accommodationId),
                ...ownerConditions({ owner }),
                ...listingMediaShownConditions({ table: accommodationMedia })
            ];
            if (state !== undefined) {
                conditions.push(eq(accommodationMedia.state, state));
            }
            if (isFeatured !== undefined) {
                conditions.push(eq(accommodationMedia.isFeatured, isFeatured));
                if (!isFeatured) conditions.push(eq(accommodationMedia.isCoverProposal, false));
            }

            const whereClause = and(...conditions);
            const offset = (page - 1) * pageSize;

            const [items, countResult] = await Promise.all([
                db
                    .select()
                    .from(accommodationMedia)
                    .where(whereClause)
                    .orderBy(asc(accommodationMedia.sortOrder))
                    .limit(pageSize)
                    .offset(offset),
                db.select({ count: count() }).from(accommodationMedia).where(whereClause)
            ]);

            const result = {
                items: items as AccommodationMedia[],
                total: Number(countResult[0]?.count ?? 0)
            };
            try {
                logQuery(this.entityName, 'findByAccommodation', logContext, result);
            } catch {}
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findByAccommodation', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findByAccommodation', logContext, err.message);
        }
    }

    /**
     * Returns the featured image row for a given accommodation, or `null` when none exists.
     *
     * At most one non-deleted row can have `is_featured = true` per accommodation — the
     * partial unique index (T-003 extras) enforces this at the DB level. This finder
     * intentionally does NOT use a LIMIT hint beyond what the index guarantees.
     *
     * @param input.accommodationId - UUID of the parent accommodation.
     * @param input.tx              - Optional transaction client.
     * @returns The featured media row, or `null` if no featured image is set.
     */
    async findFeatured(input: FindFeaturedInput): Promise<AccommodationMedia | null> {
        const { accommodationId, owner, tx } = input;
        const db = this.getClient(tx);
        const logContext = { accommodationId };

        try {
            const result = await db
                .select()
                .from(accommodationMedia)
                .where(
                    and(
                        eq(accommodationMedia.accommodationId, accommodationId),
                        eq(accommodationMedia.isFeatured, true),
                        ...ownerConditions({ owner }),
                        ...listingMediaShownConditions({ table: accommodationMedia })
                    )
                )
                .limit(1);

            const row = (result[0] as AccommodationMedia) ?? null;
            try {
                logQuery(this.entityName, 'findFeatured', logContext, row);
            } catch {}
            return row;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findFeatured', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findFeatured', logContext, err.message);
        }
    }

    /**
     * Batch-loads non-deleted media rows for multiple accommodations in a single
     * query, grouped by `accommodationId`. This is the canonical read used by
     * list/search composition (SPEC-204 T-013) to avoid the N+1 that would result
     * from calling {@link findByAccommodation} once per list item.
     *
     * Rows are returned ordered by `sort_order ASC` within each accommodation's
     * array (the SQL `ORDER BY` is global, but `sort_order` is the only ordering
     * key and grouping preserves it). Accommodations with no media are simply
     * absent from the returned map — callers should default to `[]`.
     *
     * Unlike {@link findByAccommodation} this finder is intentionally NOT paginated:
     * it loads the full media set for the given ids so composition is complete. A
     * single list page of accommodations × their galleries stays well within a
     * reasonable row budget.
     *
     * @param input.accommodationIds - UUIDs to load (empty array → empty map, no query).
     * @param input.owner            - Whose photos: the listings', one unit group's, or all.
     * @param input.state            - Optional state filter ('visible' | 'archived').
     * @param input.tx               - Optional transaction client.
     * @returns Map of accommodationId → ordered media rows.
     */
    async findByAccommodations(
        input: FindByAccommodationsInput
    ): Promise<Map<string, AccommodationMedia[]>> {
        const { accommodationIds, owner, state, isFeatured, tx } = input;
        const grouped = new Map<string, AccommodationMedia[]>();
        if (accommodationIds.length === 0) return grouped;

        const db = this.getClient(tx);
        const logContext = { count: accommodationIds.length, owner, state, isFeatured };

        try {
            const conditions = [
                inArray(accommodationMedia.accommodationId, [...accommodationIds]),
                ...ownerConditions({ owner }),
                ...listingMediaShownConditions({ table: accommodationMedia })
            ];
            if (state !== undefined) {
                conditions.push(eq(accommodationMedia.state, state));
            }
            if (isFeatured !== undefined) {
                conditions.push(eq(accommodationMedia.isFeatured, isFeatured));
                if (!isFeatured) conditions.push(eq(accommodationMedia.isCoverProposal, false));
            }

            // Secondary sort by `id` guarantees a deterministic order even when two
            // rows of the same accommodation share a `sort_order` value (should not
            // happen by design, but keeps the composed gallery order stable regardless).
            const rows = (await db
                .select()
                .from(accommodationMedia)
                .where(and(...conditions))
                .orderBy(
                    asc(accommodationMedia.sortOrder),
                    asc(accommodationMedia.id)
                )) as AccommodationMedia[];

            for (const row of rows) {
                const list = grouped.get(row.accommodationId);
                if (list) {
                    list.push(row);
                } else {
                    grouped.set(row.accommodationId, [row]);
                }
            }
            try {
                logQuery(this.entityName, 'findByAccommodations', logContext, {
                    accommodations: grouped.size,
                    rows: rows.length
                });
            } catch {}
            return grouped;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findByAccommodations', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findByAccommodations', logContext, err.message);
        }
    }
}

/**
 * Singleton instance of `AccommodationMediaModel`.
 *
 * Use this exported constant across the application instead of constructing a new
 * instance. The underlying Drizzle client is resolved lazily via `getDb()` on each
 * operation, so the singleton is safe to import at module load time.
 */
export const accommodationMediaModel = new AccommodationMediaModel();
