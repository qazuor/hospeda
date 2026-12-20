/**
 * @file experience.public-search.ts
 * @description Splits the public experience search params into what the model
 * takes as scalar `where` filters and the SQL conditions applied on top
 * (catalog membership, price, text). Page and count share it so the total
 * always describes the same set as its items (HOS-2085, HOS-3052).
 *
 * Lives outside `experience.service.ts` to keep that file from growing.
 */

import {
    buildExperienceCatalogConditions,
    buildExperienceDestinationCondition,
    buildExperiencePriceConditions,
    buildSearchCondition
} from '@repo/db';
import type { ExperienceSearch } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';

/** Input of {@link resolveExperiencePublicSearch}. */
export interface ResolveExperiencePublicSearchInput {
    /** Validated search parameters. */
    readonly params: ExperienceSearch;
    /** Columns searched by the free-text `q` filter. */
    readonly searchableColumns: Parameters<typeof buildSearchCondition>[1];
    /** Resolves the experience table; only called when `q` is set (lazy, like before the extraction). */
    readonly getTable: () => Parameters<typeof buildSearchCondition>[2];
}

/** Output of {@link resolveExperiencePublicSearch}. */
export interface ResolvedExperiencePublicSearch {
    /** Plain column filters forwarded to the model `where`. */
    readonly scalarFilters: Record<string, unknown>;
    /** Caller's `featuredFirst` flag. */
    readonly featuredFirst: boolean | undefined;
    /** Junction, price and text conditions (empty when none are active). */
    readonly additionalConditions: SQL[];
}

/**
 * Resolves the public search params into model filters and extra conditions.
 *
 * `minRating` / `maxRating` are stripped and NOT applied: they read a derived
 * aggregate the current model query does not expose. `minPrice` / `maxPrice` /
 * `includeNoPrice` never reach the `where`; they ride as conditions on
 * `price_from` (centavos).
 *
 * @param input - See {@link ResolveExperiencePublicSearchInput}.
 * @returns See {@link ResolvedExperiencePublicSearch}.
 */
export function resolveExperiencePublicSearch({
    params,
    searchableColumns,
    getTable
}: ResolveExperiencePublicSearchInput): ResolvedExperiencePublicSearch {
    const {
        page: _page,
        pageSize: _pageSize,
        sortBy: _sortBy,
        sortOrder: _sortOrder,
        featuredFirst,
        q,
        amenities,
        features,
        minRating: _minRating,
        maxRating: _maxRating,
        minPrice,
        maxPrice,
        includeNoPrice,
        includeAmenities: _includeAmenities,
        includeFeatures: _includeFeatures,
        destinationId,
        ...scalarFilters
    } = params;

    // HOS-2640: `destinationId` matches the primary AND the additional
    // destinations, so it rides as an EXISTS condition instead of a scalar.
    const additionalConditions = [
        ...(destinationId ? [buildExperienceDestinationCondition({ destinationId })] : []),
        ...buildExperienceCatalogConditions({ amenities, features }),
        ...buildExperiencePriceConditions({ minPrice, maxPrice, includeNoPrice })
    ];
    if (q && q.trim().length > 0) {
        const searchCondition = buildSearchCondition(q, searchableColumns, getTable());
        if (searchCondition) additionalConditions.push(searchCondition);
    }
    return { scalarFilters, featuredFirst, additionalConditions };
}
