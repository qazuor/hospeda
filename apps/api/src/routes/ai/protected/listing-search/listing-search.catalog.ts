/**
 * Amenity / feature catalog of one listing vertical, for the AI search
 * (HOS-3049).
 *
 * The accommodation search ships a curated static allowlist; venue and
 * experience catalogs are small and owned by the DB (`applicable_verticals`),
 * so the allowlist is read per request. The SAME rows are used twice: their
 * slugs go into the prompt, and the model's answer is resolved back to their
 * ids in memory. A slug the model invents therefore resolves to nothing and
 * can never become a filter.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.catalog
 */

import { amenities, and, eq, features, getDb, isNull, sql } from '@repo/db';
import type { AiListingSearchVertical } from '@repo/schemas';
import { apiLogger } from '../../../../utils/logger.js';

/** `id` + `slug` of one catalog row. */
export interface ListingCatalogRow {
    readonly id: string;
    readonly slug: string;
}

/** The vertical's active amenity and feature rows. */
export interface ListingCatalog {
    readonly amenities: readonly ListingCatalogRow[];
    readonly features: readonly ListingCatalogRow[];
}

/** The catalog used when the lookup fails: no catalog slot can resolve. */
const EMPTY_CATALOG: ListingCatalog = { amenities: [], features: [] };

/**
 * Loads the active, non-deleted amenity and feature rows scoped to a vertical.
 *
 * Non-fatal, like every lookup of the accommodation pipeline: a DB failure is
 * logged and degrades to an empty catalog, so the turn still runs (without
 * catalog filters) instead of answering a JSON 500 after the provider call.
 *
 * @param input.vertical - The listing vertical (`applicable_verticals` value).
 * @returns The vertical's catalog rows.
 */
export async function loadListingCatalog(input: {
    readonly vertical: AiListingSearchVertical;
}): Promise<ListingCatalog> {
    const { vertical } = input;
    try {
        const db = getDb();
        const [amenityRows, featureRows] = await Promise.all([
            db
                .select({ id: amenities.id, slug: amenities.slug })
                .from(amenities)
                .where(
                    and(
                        isNull(amenities.deletedAt),
                        eq(amenities.lifecycleState, 'ACTIVE'),
                        sql`${vertical} = ANY(${amenities.applicableVerticals})`
                    )
                ),
            db
                .select({ id: features.id, slug: features.slug })
                .from(features)
                .where(
                    and(
                        isNull(features.deletedAt),
                        eq(features.lifecycleState, 'ACTIVE'),
                        sql`${vertical} = ANY(${features.applicableVerticals})`
                    )
                )
        ]);
        return { amenities: amenityRows, features: featureRows };
    } catch (error) {
        apiLogger.warn(
            { vertical, error: error instanceof Error ? error.message : String(error) },
            'listing-search-chat: catalog lookup failed (non-fatal, catalog filters disabled)'
        );
        return EMPTY_CATALOG;
    }
}

/** Result of {@link resolveCatalogSlugs}. */
export interface ResolvedCatalogSlugs {
    /** Ids of the slugs that exist in the catalog, in request order. */
    readonly ids: readonly string[];
    /** Slugs that exist in the catalog. */
    readonly resolved: readonly string[];
    /** Slugs the catalog does not have (the model invented or misspelled them). */
    readonly unresolved: readonly string[];
}

/**
 * Resolves model-emitted slugs against catalog rows, in memory.
 *
 * @param input.slugs - Slugs from the slot bag.
 * @param input.rows - The vertical's catalog rows.
 * @returns Resolved ids/slugs and the slugs that matched nothing.
 */
export function resolveCatalogSlugs(input: {
    readonly slugs: readonly string[] | undefined;
    readonly rows: readonly ListingCatalogRow[];
}): ResolvedCatalogSlugs {
    const bySlug = new Map(input.rows.map((row) => [row.slug, row.id]));
    const ids: string[] = [];
    const resolved: string[] = [];
    const unresolved: string[] = [];
    for (const slug of new Set(input.slugs ?? [])) {
        const id = bySlug.get(slug);
        if (id === undefined) {
            unresolved.push(slug);
        } else {
            ids.push(id);
            resolved.push(slug);
        }
    }
    return { ids, resolved, unresolved };
}
