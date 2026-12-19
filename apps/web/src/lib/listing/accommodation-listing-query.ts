/**
 * @file accommodation-listing-query.ts
 * @description Single source of truth for the accommodation listing's public API
 * query (HOS-3158). Both `pages/[lang]/alojamientos/index.astro` and the AI search
 * preview loader build the list request through {@link readAccommodationListingQuery},
 * so "the preview is the first rows of the listing the 'Ver todos' link opens" holds
 * by construction: same filters, same sort, same page size.
 */

import { parseAccommodationListingFilters } from '@/lib/accommodation-listing-filters/parse-listing-filters';

/** Page size of the accommodation listing (also what the preview slices). */
export const ACCOMMODATION_LISTING_PAGE_SIZE = 20;

/**
 * Maps the URL's user-friendly sort key (e.g. `featured`, `priceAsc`) to the
 * backend `(sortBy, sortOrder)` pair. Mirrors the map that used to live inline in
 * `alojamientos/index.astro`; all `sortBy` fields must stay whitelisted in
 * `apps/api/src/routes/accommodation/public/list.ts > ALLOWED_SORT_FIELDS`.
 */
export const ACCOMMODATION_SORT_OPTION_MAP: Readonly<
    Record<string, { readonly sortBy: string; readonly sortOrder: 'asc' | 'desc' }>
> = {
    featured: { sortBy: 'isFeatured', sortOrder: 'desc' },
    mostSaved: { sortBy: 'mostSaved', sortOrder: 'desc' },
    ratingDesc: { sortBy: 'averageRating', sortOrder: 'desc' },
    mostReviewed: { sortBy: 'reviewsCount', sortOrder: 'desc' },
    newest: { sortBy: 'createdAt', sortOrder: 'desc' },
    nameAsc: { sortBy: 'name', sortOrder: 'asc' },
    nameDesc: { sortBy: 'name', sortOrder: 'desc' },
    priceAsc: { sortBy: 'price', sortOrder: 'asc' },
    priceDesc: { sortBy: 'price', sortOrder: 'desc' },
    // Synthetic — backend orders by haversine distance from the geo center when
    // `latitude`/`longitude` are present, otherwise drops the field.
    distance: { sortBy: 'distance', sortOrder: 'asc' }
};

/** Default sort key when the URL has no `sortBy`. */
export const ACCOMMODATION_DEFAULT_SORT_KEY = 'featured';

/**
 * Resolves the encoded sort key, degrading `distance` to the default when no geo
 * filter is active (the backend would silently drop it too; cleaning it here keeps
 * the UI label matching what is actually applied).
 *
 * @param input.rawSortKey - The `sortBy` URL value (already defaulted by the caller).
 * @param input.hasGeoRadius - Whether a geo/POI radius filter is active.
 * @returns The resolved sort key.
 */
export function resolveAccommodationSortKey(input: {
    readonly rawSortKey: string;
    readonly hasGeoRadius: boolean;
}): string {
    if (input.rawSortKey === 'distance' && !input.hasGeoRadius) {
        return ACCOMMODATION_DEFAULT_SORT_KEY;
    }
    return ACCOMMODATION_SORT_OPTION_MAP[input.rawSortKey] === undefined
        ? ACCOMMODATION_DEFAULT_SORT_KEY
        : input.rawSortKey;
}

/** Result of {@link readAccommodationListingQuery}. */
export interface AccommodationListingQuery {
    /** Resolved UI sort key (degraded when applicable). */
    readonly sortKey: string;
    /** Parsed page (>= 1). */
    readonly page: number;
    /** Fixed page size. */
    readonly pageSize: number;
    /** The exact object passed to `accommodationsApi.list`. */
    readonly query: {
        readonly page: number;
        readonly pageSize: number;
        readonly [key: string]: unknown;
    };
}

/**
 * Reads an accommodation listing URL into the public API list query, exactly as the
 * SSR page builds it: allowlisted filters (parsed defensively), the resolved sort,
 * and `includeAmenities: true`.
 *
 * @param input.url - The listing URL (locale-prefixed path + query).
 * @returns The parsed page and the API query.
 */
export function readAccommodationListingQuery({
    url
}: {
    readonly url: URL;
}): AccommodationListingQuery {
    const parsed = parseAccommodationListingFilters({ searchParams: url.searchParams });
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const rawSortKey = url.searchParams.get('sortBy') ?? ACCOMMODATION_DEFAULT_SORT_KEY;
    const sortKey = resolveAccommodationSortKey({
        rawSortKey,
        hasGeoRadius: parsed.hasGeoRadius
    });
    const sort =
        ACCOMMODATION_SORT_OPTION_MAP[sortKey] ??
        ACCOMMODATION_SORT_OPTION_MAP[ACCOMMODATION_DEFAULT_SORT_KEY];

    return {
        sortKey,
        page,
        pageSize: ACCOMMODATION_LISTING_PAGE_SIZE,
        query: {
            page,
            pageSize: ACCOMMODATION_LISTING_PAGE_SIZE,
            ...parsed.apiQuery,
            sortBy: sort.sortBy,
            sortOrder: sort.sortOrder,
            includeAmenities: true
        }
    };
}
