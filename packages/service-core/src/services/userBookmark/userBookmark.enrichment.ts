/**
 * @file userBookmark.enrichment.ts
 * @description Polymorphic enrichment helper that hydrates bookmarks with the
 * referenced entity's display data (name/title, slug, featured image URL).
 *
 * Bookmarks store only `entityId` + `entityType` polymorphic references. To
 * render a meaningful card (title + image + link), the API needs to JOIN
 * across the target tables: `accommodations`, `destinations`, `events`, `posts`,
 * `experiences`, `venues`. Rather than coupling each consumer to the
 * per-entity model layer, this helper batches one query per entity type and
 * returns a lookup map keyed by `entityId`.
 *
 * Used by both `UserBookmarkService.listBookmarksByUser` and
 * `UserBookmarkCollectionService.getCollectionById`.
 */

import {
    accommodationMediaModel,
    accommodations,
    type DrizzleClient,
    destinations,
    events,
    experienceMediaModel,
    experiences,
    getDb,
    posts,
    venueMediaModel,
    venues
} from '@repo/db';
import type { EntityTypeEnum, UserBookmark } from '@repo/schemas';
import { inArray } from 'drizzle-orm';
import { isApprovedPhoto } from '../media/validate-cover-candidate';

/**
 * Display data extracted from the referenced entity for rendering a bookmark
 * card. All fields are nullable because the referenced entity may have been
 * soft-deleted or the `entityType` may be one that we do not enrich (e.g.
 * USER, ATTRACTION).
 */
export interface BookmarkEntityInfo {
    /** Display name. Falls back to `posts.title` for POST bookmarks. */
    readonly entityName: string | null;
    /** URL-friendly slug for building the entity detail link. */
    readonly entitySlug: string | null;
    /** Featured image URL extracted from `media.featuredImage.url`. */
    readonly entityImage: string | null;
}

const EMPTY_INFO: BookmarkEntityInfo = {
    entityName: null,
    entitySlug: null,
    entityImage: null
};

type EnrichableEntityType =
    | 'ACCOMMODATION'
    | 'DESTINATION'
    | 'EVENT'
    | 'POST'
    | 'EXPERIENCE'
    | 'VENUE';

const ENRICHABLE_TYPES: readonly EnrichableEntityType[] = [
    'ACCOMMODATION',
    'DESTINATION',
    'EVENT',
    'POST',
    'EXPERIENCE',
    'VENUE'
] as const;

/**
 * Bookmark shape returned by enrichment. Extends the persisted UserBookmark
 * with the three nullable entity fields. Consumers that don't need enrichment
 * can keep using plain `UserBookmark`.
 */
export type UserBookmarkWithEntityInfo = UserBookmark & BookmarkEntityInfo;

/**
 * Hydrates each bookmark with display data from the referenced entity.
 *
 * Strategy:
 * 1. Group bookmark entity IDs by `entityType`.
 * 2. Run one batched query per known entity type (max 6 entity-type queries + 3
 *    media batches = 9 queries regardless of bookmark count):
 *    - ACCOMMODATION / EXPERIENCE / venue: `SELECT id, name, slug WHERE id
 *      IN (...)` plus one batched call to that vertical's relational media table
 *      for the featured image URL. Their photos are rows, not JSONB (SPEC-204
 *      for accommodations, HOS-372 for venue and experience), and the `media` blob is being
 *      dropped — reading it here returned nothing on a freshly seeded database.
 *    - DESTINATION / EVENT / POST: `SELECT id, name|title, slug, media WHERE id
 *      IN (...)`. These three still keep their whole media object in JSONB.
 * 3. Merge the lookup into each bookmark; missing/unknown types leave the
 *    three info fields as `null`.
 *
 * @param bookmarks - Bookmarks to enrich (typically a single page of results)
 * @param tx - Optional Drizzle transaction client; falls back to `getDb()`
 */
export async function enrichBookmarksWithEntityInfo(
    bookmarks: readonly UserBookmark[],
    tx?: DrizzleClient
): Promise<UserBookmarkWithEntityInfo[]> {
    if (bookmarks.length === 0) {
        return [];
    }

    const idsByType = new Map<EnrichableEntityType, string[]>();
    for (const type of ENRICHABLE_TYPES) {
        idsByType.set(type, []);
    }
    for (const bookmark of bookmarks) {
        const list = idsByType.get(bookmark.entityType as EnrichableEntityType);
        if (list) {
            list.push(bookmark.entityId);
        }
    }

    const db = tx ?? getDb();
    const lookup = new Map<string, BookmarkEntityInfo>();

    const accommodationIds = idsByType.get('ACCOMMODATION') ?? [];
    const destinationIds = idsByType.get('DESTINATION') ?? [];
    const eventIds = idsByType.get('EVENT') ?? [];
    const postIds = idsByType.get('POST') ?? [];
    const experienceIds = idsByType.get('EXPERIENCE') ?? [];
    const venueIds = idsByType.get('VENUE') ?? [];

    // Run all per-type queries in parallel — they are independent.
    // SPEC-204: accommodation rows no longer select `media` (JSONB blob).
    // Featured image URLs are loaded from the relational accommodation_media
    // table via a single batched findByAccommodations call after these queries.
    const [
        accommodationRows,
        accommodationMediaMap,
        destinationRows,
        eventRows,
        postRows,
        experienceRows,
        experienceMediaMap,
        venueRows,
        venueMediaMap
    ] = await Promise.all([
        accommodationIds.length > 0
            ? db
                  .select({
                      id: accommodations.id,
                      name: accommodations.name,
                      slug: accommodations.slug
                  })
                  .from(accommodations)
                  .where(inArray(accommodations.id, accommodationIds))
            : Promise.resolve([]),
        // Batch-load featured visible media rows for all accommodation ids.
        // One extra query max, no N+1. Accommodations with no featured photo
        // are simply absent from the map.
        accommodationIds.length > 0
            ? accommodationMediaModel.findByAccommodations({
                  accommodationIds,
                  owner: 'listing',
                  state: 'visible',
                  tx
              })
            : Promise.resolve(new Map()),
        destinationIds.length > 0
            ? db
                  .select({
                      id: destinations.id,
                      name: destinations.name,
                      slug: destinations.slug,
                      media: destinations.media
                  })
                  .from(destinations)
                  .where(inArray(destinations.id, destinationIds))
            : Promise.resolve([]),
        eventIds.length > 0
            ? db
                  .select({
                      id: events.id,
                      name: events.name,
                      slug: events.slug,
                      media: events.media
                  })
                  .from(events)
                  .where(inArray(events.id, eventIds))
            : Promise.resolve([]),
        postIds.length > 0
            ? db
                  .select({
                      id: posts.id,
                      title: posts.title,
                      slug: posts.slug,
                      media: posts.media
                  })
                  .from(posts)
                  .where(inArray(posts.id, postIds))
            : Promise.resolve([]),
        experienceIds.length > 0
            ? db
                  .select({
                      id: experiences.id,
                      name: experiences.name,
                      slug: experiences.slug
                  })
                  .from(experiences)
                  .where(inArray(experiences.id, experienceIds))
            : Promise.resolve([]),
        // HOS-372: same relational batch load as accommodations above.
        experienceIds.length > 0
            ? experienceMediaModel.findByExperiences({
                  experienceIds,
                  state: 'visible',
                  tx
              })
            : Promise.resolve(new Map()),
        venueIds.length > 0
            ? db
                  .select({
                      id: venues.id,
                      name: venues.name,
                      slug: venues.slug
                  })
                  .from(venues)
                  .where(inArray(venues.id, venueIds))
            : Promise.resolve([]),
        venueIds.length > 0
            ? venueMediaModel.findByVenues({
                  venueIds: venueIds,
                  state: 'visible',
                  tx
              })
            : Promise.resolve(new Map())
    ]);

    /**
     * Featured image URL for an entity, read from a relational media map.
     *
     * Shared by the three verticals whose photos live in per-vertical media
     * tables (SPEC-204 for accommodations, HOS-372 for venue and experience). Entities with
     * no featured row are simply absent from the map. One nobody approved gives no image, as in the
     * public lists: whoever has the favorite is not the owner of the photo.
     */
    const featuredUrlFrom = (map: unknown, entityId: string): string | null => {
        const rows = (
            map as Map<string, { isFeatured: boolean; moderationState: string; url: string }[]>
        ).get(entityId);
        return rows?.find((row) => row.isFeatured && isApprovedPhoto(row))?.url ?? null;
    };

    for (const row of accommodationRows) {
        lookup.set(row.id, {
            entityName: row.name,
            entitySlug: row.slug,
            entityImage: featuredUrlFrom(accommodationMediaMap, row.id)
        });
    }
    for (const row of destinationRows) {
        const media = row.media as { featuredImage?: { url?: string } } | null | undefined;
        lookup.set(row.id, {
            entityName: row.name,
            entitySlug: row.slug,
            entityImage: media?.featuredImage?.url ?? null
        });
    }
    for (const row of eventRows) {
        const media = row.media as { featuredImage?: { url?: string } } | null | undefined;
        lookup.set(row.id, {
            entityName: row.name,
            entitySlug: row.slug,
            entityImage: media?.featuredImage?.url ?? null
        });
    }
    for (const row of postRows) {
        const media = row.media as { featuredImage?: { url?: string } } | null | undefined;
        lookup.set(row.id, {
            entityName: row.title,
            entitySlug: row.slug,
            entityImage: media?.featuredImage?.url ?? null
        });
    }
    for (const row of experienceRows) {
        lookup.set(row.id, {
            entityName: row.name,
            entitySlug: row.slug,
            entityImage: featuredUrlFrom(experienceMediaMap, row.id)
        });
    }
    for (const row of venueRows) {
        lookup.set(row.id, {
            entityName: row.name,
            entitySlug: row.slug,
            entityImage: featuredUrlFrom(venueMediaMap, row.id)
        });
    }

    return bookmarks.map((bookmark) => ({
        ...bookmark,
        ...(lookup.get(bookmark.entityId) ?? EMPTY_INFO)
    }));
}

/**
 * Convenience export — the list of entity types that this helper enriches.
 * Useful for callers that want to narrow `entityType` filters before calling.
 */
export const ENRICHABLE_BOOKMARK_TYPES: readonly EntityTypeEnum[] =
    ENRICHABLE_TYPES as readonly EntityTypeEnum[];
