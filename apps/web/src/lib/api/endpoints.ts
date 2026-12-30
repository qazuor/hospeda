/**
 * Pre-configured endpoint functions for consuming public API routes.
 * Each entity has a namespace with typed methods for its endpoints.
 */
import type {
    AccommodationFamilyFilter,
    AccommodationPublic,
    AccommodationSummary,
    AllianceLeadCreateInput,
    AmenityPublic,
    AnnouncementItem,
    DestinationPointOfInterestSummary,
    DestinationPublic,
    EventOrganizerPublic,
    EventPublic,
    EventSummary,
    ExperiencePublicFilterOptions,
    ExperiencePublicListItem,
    ExternalReputationBlock,
    FeaturePublic,
    NearbyPoi,
    PartnerApplicationSubmitSchema,
    PartnerPublic,
    PoiCategoryPublic,
    PointOfInterestPublic,
    PostListItem,
    PostPublic,
    PostSummary,
    PublicBusinessLine,
    PublicHostTradeCatalog,
    QrCodeResolution,
    ReputationTarget,
    VenuePromotionPublic,
    VenuePublic,
    VenuePublicFilterOptions,
    VenuePublicListItem
} from '@repo/schemas';
import { apiClient } from './client';
import type { ExperienceListParams } from './experience-list-params';
import { unwrapFaqListResult } from './faq-list';
import { SSR_PUBLIC_CACHE_TTL_MS } from './ssr-cache';
import type { ApiResult, PaginatedResponse, PaginationMeta } from './types';

// Re-exported so call sites that opt endpoints into the SSR cache (HOS-103) can
// import the TTL constant from the same module as the endpoint functions.
export { SSR_PUBLIC_CACHE_TTL_MS } from './ssr-cache';

/** Review item with user info (from GET /accommodations/:id/reviews). */
interface AccommodationReviewPublicItem {
    readonly id: string;
    readonly title?: string;
    readonly content?: string;
    readonly averageRating?: number;
    readonly rating?: Record<string, number>;
    readonly user?: { readonly name: string | null; readonly image: string | null };
    readonly createdAt?: string;
}

/**
 * Review item with user info (from GET /destinations/:id/reviews).
 * Mirrors the public destination review schema; the rating object holds the
 * 16-dimension breakdown that the destination review entity supports.
 */
interface DestinationReviewPublicItem {
    readonly id: string;
    readonly title?: string;
    readonly content?: string;
    readonly averageRating?: number;
    readonly rating?: Record<string, number>;
    readonly user?: { readonly name: string | null; readonly image: string | null };
    readonly createdAt?: string;
}

/** Aggregated stats for a destination (from GET /destinations/:id/stats). */
interface DestinationStatsItem {
    readonly accommodationsCount: number;
    readonly reviewsCount: number;
    readonly averageRating: number;
    readonly attractionsCount: number;
    readonly eventsCount: number;
}

const BASE = '/api/v1/public';

/** Read external reputation without forwarding any session credentials. */
export function getListingExternalReputation({
    vertical,
    listingId
}: ReputationTarget): Promise<ApiResult<ExternalReputationBlock>> {
    const paths = {
        accommodation: `${BASE}/accommodations/${listingId}/external-reputation`,
        venue: `${BASE}/venues/${listingId}/external-reputation`,
        experience: `${BASE}/experiences/${listingId}/external-reputation`
    };
    return apiClient.get({ path: paths[vertical] });
}

// --- Testimonials ---

/** Testimonial type from API */
interface TestimonialItem {
    id: string;
    type: 'accommodation' | 'destination';
    entityId: string;
    entityName: string;
    userName: string;
    avatarUrl?: string;
    rating: number;
    comment: string;
    date: string;
}

/** Public testimonials API endpoints */
export const testimonialsApi = {
    /** List testimonials (mixed accommodation + destination reviews) */
    list(params?: {
        page?: number;
        pageSize?: number;
        /**
         * HOS-103: opt in to the short-TTL SSR cache. Pass
         * `SSR_PUBLIC_CACHE_TTL_MS` ONLY from bounded call sites (the homepage);
         * never from unbounded/search contexts.
         */
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<TestimonialItem>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/testimonials`, params: query, cacheTtlMs });
    }
};

// --- Global announcements (SPEC-156) ---

/**
 * Public global announcements API. Reads the currently-active items from
 * the public, cacheable endpoint shipped in SPEC-156 PR-1 (T-010). The API
 * filters by [startsAt, endsAt] server-side so this method returns a flat
 * array — no pagination envelope.
 */
export const announcementsApi = {
    /** List currently active global announcements (server-side date filtered). */
    list(): Promise<ApiResult<ReadonlyArray<AnnouncementItem>>> {
        // HOS-103: rendered on EVERY page via GlobalAnnouncements — short-TTL SSR
        // cache so it hits the API at most once per TTL, not once per page render.
        // The API already caches announcements ~5min and both server + client
        // re-filter by date, so a 60s client cache never surfaces stale items.
        return apiClient.get({
            path: `${BASE}/announcements`,
            cacheTtlMs: SSR_PUBLIC_CACHE_TTL_MS
        });
    }
};

// --- Accommodations ---

/** Public accommodation API endpoints */
export const accommodationsApi = {
    /** List accommodations with pagination, search, sorting, and filters */
    list(params?: {
        page?: number;
        pageSize?: number;
        q?: string;
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
        type?: string;
        types?: string;
        /** `MULTI` complexes and hotels, `SINGLE` common listings only (HOS-55). */
        family?: AccommodationFamilyFilter;
        isFeatured?: boolean;
        destinationId?: string;
        destinationIds?: string;
        /**
         * HOS-3154: accommodations of every destination in this one's subtree
         * (the destination itself included). A department lists its cities'.
         */
        ancestorId?: string;
        includeAmenities?: boolean;
        includeFeatures?: boolean;
        minPrice?: number;
        maxPrice?: number;
        currency?: string;
        minGuests?: number;
        maxGuests?: number;
        minBedrooms?: number;
        maxBedrooms?: number;
        minBathrooms?: number;
        maxBathrooms?: number;
        minRating?: number;
        hasPool?: boolean;
        hasWifi?: boolean;
        allowsPets?: boolean;
        hasParking?: boolean;
        amenities?: string;
        /** Comma-separated feature IDs to filter by. */
        features?: string;
        /** Include accommodations without a listed price. */
        includeNoPrice?: boolean;
        /** Include accommodations without any reviews/rating. */
        includeNoReviews?: boolean;
        /** SPEC-097 — viewport bbox (top edge latitude). */
        bboxNorth?: number;
        /** SPEC-097 — viewport bbox (bottom edge latitude). */
        bboxSouth?: number;
        /** SPEC-097 — viewport bbox (right edge longitude). */
        bboxEast?: number;
        /** SPEC-097 — viewport bbox (left edge longitude). */
        bboxWest?: number;
        /** Geo radius — latitude of the search center (decimal degrees). */
        latitude?: number;
        /** Geo radius — longitude of the search center (decimal degrees). */
        longitude?: number;
        /** Geo radius — radius in kilometers around (latitude, longitude). */
        radius?: number;
        /**
         * HOS-113 §6.2 / HOS-142 G-6 — "near a point of interest" proximity
         * search. Resolved server-side to `{ latitude, longitude }`, feeding
         * the same geo-radius path as `latitude`/`longitude` above. Mutually
         * exclusive with `poiSlug` (400 if both are sent); takes precedence
         * over `poiSlug` when both are present.
         */
        poiId?: string;
        /** HOS-113 §6.2 — slug form of `poiId`. */
        poiSlug?: string;
        /**
         * Availability filter — first night of the stay, `YYYY-MM-DD`.
         *
         * The server excludes any accommodation with a blocked
         * `accommodation_occupancy` row inside `[checkIn, checkOut)`, so the
         * checkout day itself stays free.
         *
         * **Both dates are required for the filter to apply**: the model
         * ignores a lone `checkIn` or `checkOut` (back-compat with pre-HOS-43
         * callers) and does so silently. Send the pair or neither — use
         * {@link buildAvailabilityParams}.
         *
         * H-120: these were absent from this type, so a listing page that had
         * the dates in the URL could not forward them even if it tried. The
         * sidebar echoed the visitor's chosen dates back at them while the
         * results were never filtered.
         */
        checkIn?: string;
        /** Availability filter — checkout day, `YYYY-MM-DD`. See `checkIn`. */
        checkOut?: string;
        /**
         * HOS-103: opt in to the short-TTL SSR cache. Pass
         * `SSR_PUBLIC_CACHE_TTL_MS` ONLY from bounded call sites (the homepage
         * "featured" strip). Do NOT pass it from the filterable listing/map/search
         * pages — their user-controlled params are high-cardinality and would
         * churn the cache without benefit.
         */
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<AccommodationPublic>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/accommodations`, params: query, cacheTtlMs });
    },

    /**
     * List accommodations owned by a specific user.
     *
     * Hits GET /api/v1/public/users/:userId/accommodations.
     * The `ownerId` filter is applied server-side — the client only provides
     * the user UUID via the URL path, not as a query param.
     * A non-existent user returns an empty paginated list (HTTP 200).
     *
     * @param params - User ID and optional pagination
     * @returns Paginated list of the owner's active accommodations
     *
     * @example
     * ```ts
     * const result = await accommodationsApi.listByOwner({
     *   userId: 'user-uuid',
     *   pageSize: 4
     * });
     * ```
     */
    listByOwner({
        userId,
        page,
        pageSize
    }: {
        readonly userId: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<AccommodationPublic>>> {
        return apiClient.getList({
            path: `${BASE}/users/${userId}/accommodations`,
            params: { page, pageSize }
        });
    },

    /** Get accommodation by slug */
    getBySlug({ slug }: { slug: string }): Promise<ApiResult<AccommodationPublic>> {
        return apiClient.get({ path: `${BASE}/accommodations/slug/${slug}` });
    },

    /** Get accommodation by ID */
    getById({ id }: { id: string }): Promise<ApiResult<AccommodationPublic>> {
        return apiClient.get({ path: `${BASE}/accommodations/${id}` });
    },

    /**
     * Get the first page of accommodations for a destination (preview strips).
     *
     * NOTE: This endpoint (`GET /public/accommodations/destination/:id`) returns
     * `{ accommodations: AccommodationPublic[] }` — NOT a paginated envelope, and
     * the API route hardcodes `page: 1, pageSize: 20`, so it returns at most the
     * first 20 accommodations (never "all"). Do NOT assume `.items` or
     * `.pagination` fields exist on the response data. For a paginated listing,
     * use `list({ destinationId, page, pageSize })` instead.
     */
    getByDestination({
        destinationId
    }: {
        destinationId: string;
    }): Promise<ApiResult<{ readonly accommodations: readonly AccommodationPublic[] }>> {
        return apiClient.get({
            path: `${BASE}/accommodations/destination/${destinationId}`
        });
    },

    /**
     * Get top-rated accommodations for a destination.
     *
     * @param params - Destination ID to filter by
     * @returns Paginated list of top-rated accommodations
     *
     * @example
     * ```ts
     * const result = await accommodationsApi.getTopRatedByDestination({ destinationId: 'dest-uuid' });
     * ```
     */
    getTopRatedByDestination({
        destinationId
    }: {
        readonly destinationId: string;
    }): Promise<ApiResult<PaginatedResponse<AccommodationPublic>>> {
        return apiClient.getList({
            path: `${BASE}/accommodations/destination/${destinationId}/top-rated`
        });
    },

    /**
     * Get a lightweight summary for an accommodation.
     *
     * @param params - Accommodation ID to summarize
     * @returns Summary record with key fields only
     *
     * @example
     * ```ts
     * const result = await accommodationsApi.getSummary({ id: 'acc-uuid' });
     * ```
     */
    getSummary({ id }: { readonly id: string }): Promise<ApiResult<AccommodationSummary>> {
        return apiClient.get({ path: `${BASE}/accommodations/${id}/summary` });
    },

    /** Get similar accommodations (by type or destination). */
    getSimilar({
        id,
        limit
    }: {
        readonly id: string;
        readonly limit?: number;
    }): Promise<ApiResult<AccommodationPublic[]>> {
        return apiClient.get({
            path: `${BASE}/accommodations/${id}/similar`,
            params: limit == null ? undefined : { limit }
        });
    },

    /** Get paginated reviews for an accommodation (with user info). */
    getReviews({
        id,
        page,
        pageSize
    }: {
        readonly id: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<AccommodationReviewPublicItem>>> {
        return apiClient.getList({
            path: `${BASE}/accommodations/${id}/reviews`,
            params: { page, pageSize }
        });
    },

    /**
     * Get the external reputation block for an accommodation.
     *
     * Hits GET /api/v1/public/accommodations/:id/external-reputation.
     * Returns a validated {@link ExternalReputationBlock} with per-platform
     * items (links, aggregate rating, Google snippets when TTL valid).
     * Gracefully returns an empty block on non-2xx responses.
     *
     * @param params - Accommodation ID
     * @returns External reputation block
     *
     * @example
     * ```ts
     * const result = await accommodationsApi.getExternalReputation({ id: 'acc-uuid' });
     * ```
     */
    getExternalReputation({
        id
    }: {
        readonly id: string;
    }): Promise<ApiResult<ExternalReputationBlock>> {
        return apiClient.get({ path: `${BASE}/accommodations/${id}/external-reputation` });
    },

    /**
     * Get points of interest near an accommodation (HOS-145).
     *
     * Hits GET /api/v1/public/accommodations/:slug/nearby-pois. Returns a
     * plain `{ items: NearbyPoi[] }` object — NOT a paginated envelope — so
     * this uses `apiClient.get` (which unwraps the API's `{ data }` wrapper
     * into that object as-is) rather than `apiClient.getList` (which expects
     * a `{ items, pagination }` shape the API never sends for this route).
     * Always resolves `{ items: [] }` for an unknown slug or an
     * accommodation without coordinates — never a 404.
     *
     * @param params - Accommodation slug, plus an optional `radius` and
     *   `limit`. HOS-327: `radius` is a CEILING on each POI's own elastic
     *   radius, not the search radius — omit it to let each POI's editorial
     *   weight decide how far it reaches.
     * @returns Nearby points of interest ordered by RELEVANCE (editorial
     *   weight decayed by distance, HOS-327), each with `distanceKm`. Consume
     *   the order as given; re-sorting by distance discards the ranking.
     *
     * @example
     * ```ts
     * const result = await accommodationsApi.getNearbyPois({ slug: 'cabana-del-rio' });
     * if (result.ok) {
     *   const pois = result.data.items;
     * }
     * ```
     */
    getNearbyPois({
        slug,
        radius,
        limit
    }: {
        readonly slug: string;
        readonly radius?: number;
        readonly limit?: number;
    }): Promise<ApiResult<{ readonly items: readonly NearbyPoi[] }>> {
        const params: Record<string, unknown> = {};
        if (radius !== undefined) params.radius = radius;
        if (limit !== undefined) params.limit = limit;
        return apiClient.get({
            path: `${BASE}/accommodations/${slug}/nearby-pois`,
            params: Object.keys(params).length > 0 ? params : undefined
        });
    }
};

// --- Amenities ---

/** Public amenity API endpoints */
export const amenitiesApi = {
    /** List amenities with pagination and filters */
    list(params?: {
        page?: number;
        pageSize?: number;
        isActive?: boolean;
        isFeatured?: boolean;
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
        /**
         * SPEC-266: scope the catalog to one vertical. The accommodation editor
         * needs `accommodation` so venue/experience amenities stay out of
         * its checkbox group. Added in HOS-318 — without it the editor page had
         * to bypass this wrapper with a raw `fetch`, which apps/web forbids.
         */
        applicableVertical?: 'accommodation' | 'venue' | 'experience';
        /**
         * HOS-103: opt in to the short-TTL SSR cache. Pass
         * `SSR_PUBLIC_CACHE_TTL_MS` ONLY from bounded call sites. HOS-299 added
         * the accommodations listing surfaces, whose catalog reads are fixed and
         * identical on every render — NOT the listing query itself, which is
         * high-cardinality (see the note on `accommodationsApi.list`).
         */
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<AmenityPublic>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/amenities`, params: query, cacheTtlMs });
    }
};

// --- Features ---

/** Public feature API endpoints */
export const featuresApi = {
    /** List features with pagination and filters */
    list(params?: {
        page?: number;
        pageSize?: number;
        isFeatured?: boolean;
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
        /** SPEC-266: scope the catalog to one vertical. See `amenitiesApi.list`. */
        applicableVertical?: 'accommodation' | 'venue' | 'experience';
        /**
         * HOS-103: opt in to the short-TTL SSR cache. Pass
         * `SSR_PUBLIC_CACHE_TTL_MS` ONLY from bounded call sites. HOS-299 added
         * the accommodations listing surfaces, whose catalog reads are fixed and
         * identical on every render — NOT the listing query itself, which is
         * high-cardinality (see the note on `accommodationsApi.list`).
         */
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<FeaturePublic>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/features`, params: query, cacheTtlMs });
    }
};

// --- Attractions ---

/** Public attraction API endpoints */
export const attractionsApi = {
    /**
     * Get attraction by slug.
     *
     * The path segment is `slug`, not `by-slug`: the API registers
     * `/attractions/slug/{slug}`. The mismatch made every attraction detail page
     * 404 with a "Route not found" that masked a second bug behind it.
     */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.get({ path: `${BASE}/attractions/slug/${slug}` });
    },

    /**
     * List the destinations that offer a given attraction.
     *
     * Backs the `/destinos/atraccion/{slug}/` landing: an attraction is a
     * taxonomy term, so its page lists the destinations that have it rather
     * than describing the term.
     */
    getDestinations({
        id
    }: {
        readonly id: string;
    }): Promise<ApiResult<ReadonlyArray<Record<string, unknown>>>> {
        return apiClient.get({ path: `${BASE}/attractions/${id}/destinations` });
    }
};

// --- Points of Interest ---

/**
 * Public point-of-interest API endpoints (HOS-113 catalog, HOS-142 G-6
 * proximity-search picker). `list` doubles as the search source for the
 * accommodation search sidebar's POI-picker autocomplete: `q` free-text
 * search and `sortBy`/`sortOrder`/`isFeatured` actually reach the query
 * (HOS-142 fixed a bug where the service silently ignored them).
 */
export const pointOfInterestApi = {
    /** List/search points of interest with pagination, text search, and sort. */
    list(params?: {
        page?: number;
        pageSize?: number;
        q?: string;
        isFeatured?: boolean;
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
    }): Promise<ApiResult<PaginatedResponse<PointOfInterestPublic>>> {
        return apiClient.getList({ path: `${BASE}/points-of-interest`, params });
    },

    /**
     * Get a single point of interest by id. Used to resolve the POI-picker
     * autocomplete's display label when hydrating a `?poiId=` URL param on
     * page load (the autocomplete only has a paginated slice of the 914-row
     * catalog in memory, never the one specific POI the URL refers to).
     */
    getById({ id }: { readonly id: string }): Promise<ApiResult<PointOfInterestPublic | null>> {
        return apiClient.get({ path: `${BASE}/points-of-interest/${id}` });
    },

    /** Get a single point of interest by slug. Slug counterpart of `getById`. */
    getBySlug({
        slug
    }: {
        readonly slug: string;
    }): Promise<ApiResult<PointOfInterestPublic | null>> {
        return apiClient.get({ path: `${BASE}/points-of-interest/slug/${slug}` });
    },

    /**
     * Get the destinations that reference a point of interest.
     *
     * Backs the "Está en" block of the POI detail page. A POI is many-to-many
     * with destinations (the Molino Forclaz belongs to four), so there is no
     * single parent to read off the POI payload — the whole set has to be
     * fetched. Unpaginated by design: the largest real set is a handful.
     */
    getDestinations({
        id
    }: {
        readonly id: string;
    }): Promise<ApiResult<ReadonlyArray<Record<string, unknown>>>> {
        return apiClient.get({ path: `${BASE}/points-of-interest/${id}/destinations` });
    }
};

// --- POI Categories ---

/**
 * Public POI-category catalog API (HOS-147). The endpoint returns the full
 * ACTIVE catalog as a bare array (no pagination), already ordered by
 * displayWeight desc then slug — the source for the destination-page thematic
 * filter-chip options.
 */
export const poiCategoryApi = {
    /** List the public POI category catalog (ACTIVE only, display-ordered). */
    list(): Promise<ApiResult<ReadonlyArray<PoiCategoryPublic>>> {
        return apiClient.get({ path: `${BASE}/poi-categories` });
    }
};

// --- Host trade categories ---

/**
 * Public provider trade category catalog API (HOS-919). One call returns the
 * ACTIVE groups with their ACTIVE categories, already ordered (group weight,
 * then category weight). Public tier only: the web never reads the admin
 * catalog routes.
 */
export const hostTradeCategoryApi = {
    /**
     * Fetch the public provider trade catalog.
     *
     * GET /api/v1/public/host-trade-categories
     *
     * Never throws: a failure resolves to `{ ok: false }`, which callers use
     * to degrade (the marketing page omits its chips, the sign-up form falls
     * back to a free-text hint).
     */
    getHostTradeCatalog(): Promise<ApiResult<PublicHostTradeCatalog>> {
        return apiClient.get({ path: `${BASE}/host-trade-categories` });
    }
};

// --- Event Locations ---

/** Public event location API endpoints */
export const eventLocationsApi = {
    /** Get event location by slug */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.get({ path: `${BASE}/event-locations/slug/${slug}` });
    }
};

// --- Event Organizers ---

/**
 * Public event organizer API endpoints.
 *
 * Added for `EventCreateForm.client.tsx` (HOS-374 §5.2.2): `organizerId` is a
 * REQUIRED UUID on `EventCreateHttpSchema`, so the create form needs a catalog
 * to populate its `<select>`. No caller needed this before — the event editor
 * shows `organizerId` read-only (see `event-edit-data.ts`), and none of it was
 * wired.
 */
export const eventOrganizersApi = {
    /**
     * List event organizers, matching `destinationsApi.list`'s shape.
     *
     * @param params - Optional pagination.
     * @returns Paginated list of public event organizers.
     *
     * @example
     * ```ts
     * const result = await eventOrganizersApi.list({ pageSize: 100 });
     * ```
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<EventOrganizerPublic>>> {
        return apiClient.getList({ path: `${BASE}/event-organizers`, params });
    }
};

// --- Tags (user-tags: internal/system/user taxonomy) ---

/** Public tag API endpoints */
export const tagsApi = {
    /** Get tag by slug */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.get({ path: `${BASE}/tags/by-slug/${slug}` });
    }
};

// --- PostTags (public SEO taxonomy for blog posts — SPEC-086) ---

/**
 * Public PostTag item returned by GET /api/v1/public/posts/tags.
 * PostTags are the public SEO taxonomy for blog posts.
 * Completely separate from the user-tag subsystem (no slug on user-tags).
 */
export interface PostTagPublicItem {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly color: string;
    readonly icon: string | null | undefined;
    readonly lifecycleState: string;
    readonly description?: string | null;
    /** Only present when ?withCounts=true */
    readonly usageCount?: number;
}

/**
 * Public PostTag API endpoints (SPEC-086 — SEO taxonomy for blog posts).
 * These tags are completely separate from the user-tag subsystem.
 * Tags are managed by admins and linked to posts via r_post_post_tag.
 */
export const postTagsApi = {
    /**
     * List all ACTIVE PostTags.
     * Cache-Control: public, max-age=600 (set by the API).
     *
     * @param params - Optional params including withCounts flag
     * @returns Array of active PostTag items (with optional usageCount)
     *
     * @example
     * ```ts
     * const result = await postTagsApi.list({ withCounts: true });
     * if (result.ok) {
     *   const tagSlugs = result.data.map(t => t.slug);
     * }
     * ```
     */
    list(params?: {
        readonly withCounts?: boolean;
    }): Promise<ApiResult<readonly PostTagPublicItem[]>> {
        return apiClient.get({
            path: `${BASE}/posts/tags`,
            params: params?.withCounts ? { withCounts: 'true' } : undefined
        });
    }
};

// --- Destinations ---

/** Public destination API endpoints */
export const destinationsApi = {
    /** List destinations with pagination and hierarchy filters */
    list(params?: {
        page?: number;
        pageSize?: number;
        q?: string;
        /**
         * Restricts the columns the `q` text search runs against. 'name'
         * matches only the destination name; 'all' (default) matches name +
         * description. The city autocomplete picker uses 'name'.
         */
        searchScope?: 'all' | 'name';
        isFeatured?: boolean;
        country?: string;
        state?: string;
        city?: string;
        parentDestinationId?: string;
        destinationType?: string;
        level?: number;
        ancestorId?: string;
        includeEventCount?: boolean;
        // SPEC-098 T-052c: public sort whitelist is enforced server-side.
        // Allowed values: 'name', 'createdAt', 'mostSaved'.
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
        /**
         * HOS-103: opt in to the short-TTL SSR cache. Pass
         * `SSR_PUBLIC_CACHE_TTL_MS` ONLY from bounded call sites (the homepage
         * CITY list, requested twice per render — hero search + destinations
         * section — so in-flight de-dup + TTL collapse them to one API hit).
         */
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<DestinationPublic>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/destinations`, params: query, cacheTtlMs });
    },

    /** Get destination by slug */
    getBySlug({ slug }: { slug: string }): Promise<ApiResult<DestinationPublic>> {
        return apiClient.get({ path: `${BASE}/destinations/slug/${slug}` });
    },

    /** Get destination by ID */
    getById({ id }: { id: string }): Promise<ApiResult<DestinationPublic>> {
        return apiClient.get({ path: `${BASE}/destinations/${id}` });
    },

    /** Get direct children of a destination */
    getChildren({
        id
    }: {
        id: string;
    }): Promise<ApiResult<{ children: readonly DestinationPublic[] }>> {
        return apiClient.get({ path: `${BASE}/destinations/${id}/children` });
    },

    /**
     * Get a destination by its hierarchical path.
     *
     * @param params - Hierarchical path string (e.g. `/argentina/litoral/entre-rios`)
     * @returns The matching destination record
     *
     * @example
     * ```ts
     * const result = await destinationsApi.getByPath({ path: '/argentina/litoral' });
     * ```
     */
    getByPath({ path }: { readonly path: string }): Promise<ApiResult<DestinationPublic>> {
        return apiClient.get({ path: `${BASE}/destinations/by-path`, params: { path } });
    },

    /**
     * Get all descendant destinations of a given destination.
     *
     * @param params - Destination ID, optional max depth, and optional type filter
     * @returns Object containing the flat list of descendant destinations
     *
     * @example
     * ```ts
     * const result = await destinationsApi.getDescendants({ id: 'dest-uuid', maxDepth: 2 });
     * ```
     */
    getDescendants({
        id,
        maxDepth,
        destinationType
    }: {
        readonly id: string;
        readonly maxDepth?: number;
        readonly destinationType?: string;
    }): Promise<ApiResult<{ readonly descendants: readonly DestinationPublic[] }>> {
        return apiClient.get({
            path: `${BASE}/destinations/${id}/descendants`,
            params: { maxDepth, destinationType }
        });
    },

    /**
     * Get the ancestor chain of a destination (from root to direct parent).
     *
     * @param params - Destination ID
     * @returns Ordered list of ancestor destinations from root to parent
     *
     * @example
     * ```ts
     * const result = await destinationsApi.getAncestors({ id: 'dest-uuid' });
     * ```
     */
    getAncestors({
        id
    }: {
        readonly id: string;
    }): Promise<ApiResult<{ readonly ancestors: readonly DestinationPublic[] }>> {
        return apiClient.get({ path: `${BASE}/destinations/${id}/ancestors` });
    },

    /**
     * Get breadcrumb navigation data for a destination.
     *
     * @param params - Destination ID
     * @returns Ordered breadcrumb items from root to current destination
     *
     * @example
     * ```ts
     * const result = await destinationsApi.getBreadcrumb({ id: 'dest-uuid' });
     * ```
     */
    getBreadcrumb({ id }: { readonly id: string }): Promise<
        ApiResult<{
            readonly breadcrumb: ReadonlyArray<{
                readonly id: string;
                readonly slug: string;
                readonly name: string;
                readonly level: number;
                readonly destinationType: string;
                readonly path: string;
            }>;
        }>
    > {
        return apiClient.get({ path: `${BASE}/destinations/${id}/breadcrumb` });
    },

    /** Get accommodations associated with a destination */
    getAccommodations({
        id,
        page,
        pageSize
    }: {
        id: string;
        page?: number;
        pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<AccommodationPublic>>> {
        return apiClient.getList({
            path: `${BASE}/destinations/${id}/accommodations`,
            params: { page, pageSize }
        });
    },

    /** Get paginated reviews for a destination (with user info). */
    getReviews({
        id,
        page,
        pageSize
    }: {
        readonly id: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<DestinationReviewPublicItem>>> {
        return apiClient.getList({
            path: `${BASE}/destinations/${id}/reviews`,
            params: { page, pageSize }
        });
    },

    /** Get aggregated stats for a destination (counts + averageRating). */
    getStats({ id }: { readonly id: string }): Promise<ApiResult<DestinationStatsItem>> {
        return apiClient.get({ path: `${BASE}/destinations/${id}/stats` });
    },

    /**
     * Get a destination's points of interest, optionally filtered by relation
     * kind (HOS-146).
     *
     * The destination detail payload (`getBySlug`/`getById`) carries only the
     * PRIMARY POIs — the ones physically in the destination — because that is
     * all the SSR grid renders. The POI map calls this with
     * `relation: 'NEARBY'` after mount to pull in the far-out landmarks it
     * reveals behind the "ver alrededores" toggle, so the extra rows never
     * inflate the detail response for the pages/consumers that don't need them.
     *
     * @param params - Destination ID and optional relation filter (server default: `ALL`)
     * @returns The (possibly empty) list of POIs for that destination
     *
     * @example
     * ```ts
     * const result = await destinationsApi.getPointsOfInterest({ id, relation: 'NEARBY' });
     * if (result.ok) { renderExtraPins(result.data); }
     * ```
     */
    getPointsOfInterest({
        id,
        relation
    }: {
        readonly id: string;
        readonly relation?: 'PRIMARY' | 'NEARBY' | 'ALL';
    }): Promise<ApiResult<ReadonlyArray<DestinationPointOfInterestSummary>>> {
        return apiClient.get({
            path: `${BASE}/destinations/${id}/points-of-interest`,
            params: { relation }
        });
    }
};

// --- Events ---

/** Public event API endpoints */
export const eventsApi = {
    /** List events with pagination and filters */
    list(params?: {
        page?: number;
        pageSize?: number;
        q?: string;
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
        isFeatured?: boolean;
        category?: string;
        /**
         * Filter events by multiple categories (comma-separated
         * `EventCategoryEnum` members, e.g. `'MUSIC,CULTURE'`). When both
         * `category` and `categories` are present, the backend's array
         * takes precedence (HOS-96 US-2/US-9/US-10).
         */
        categories?: string;
        /** Filter events by destination UUID (resolved via event_locations.destination_id). */
        destinationId?: string;
        /**
         * HOS-3154: events located in any destination of this one's subtree
         * (the destination itself included). A department lists its cities'.
         */
        ancestorId?: string;
        /** ISO date string — only return events starting on or after this date. */
        startDateAfter?: string;
        /** ISO date string — only return events starting on or before this date. */
        startDateBefore?: string;
        /** Minimum event price (inclusive). */
        minPrice?: number;
        /** Maximum event price (inclusive). */
        maxPrice?: number;
        /** When true, only return free events (price === 0 or isFree flag). */
        isFree?: boolean;
        /**
         * When true and any price filter is active, also include events whose
         * `pricing` is NULL (events without an established price).
         */
        includeUnpriced?: boolean;
    }): Promise<ApiResult<PaginatedResponse<EventPublic>>> {
        return apiClient.getList({ path: `${BASE}/events`, params });
    },

    /** Get event by slug */
    getBySlug({ slug }: { slug: string }): Promise<ApiResult<EventPublic>> {
        return apiClient.get({ path: `${BASE}/events/slug/${slug}` });
    },

    /** Get event by ID */
    getById({ id }: { id: string }): Promise<ApiResult<EventPublic>> {
        return apiClient.get({ path: `${BASE}/events/${id}` });
    },

    /**
     * Get upcoming events. SPEC-095 removed the legacy `city` filter — the
     * geographic dimension now lives on `eventLocation.destinationId`.
     */
    getUpcoming(params?: {
        daysAhead?: number;
        page?: number;
        pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<EventPublic>>> {
        return apiClient.getList({ path: `${BASE}/events/upcoming`, params });
    },

    /**
     * Get a lightweight summary for an event.
     *
     * @param params - Event ID to summarize
     * @returns Summary record with key fields only
     *
     * @example
     * ```ts
     * const result = await eventsApi.getSummary({ id: 'event-uuid' });
     * ```
     */
    getSummary({ id }: { readonly id: string }): Promise<ApiResult<EventSummary>> {
        return apiClient.get({ path: `${BASE}/events/${id}/summary` });
    },

    /**
     * Get a single author's events, newest first, for the author page
     * (HOS-375 §6.2).
     *
     * Takes the author's **UUID**, not their slug — the route is
     * `GET /events/author/{authorId}`. The author page resolves the slug to an
     * id through the public author profile before calling this.
     *
     * ONLY pagination is sent, deliberately. The server's
     * `EventByAuthorHttpSchema` also declares `category`, `isFeatured`,
     * `isVirtual`, `q`, `sortBy` and `sortOrder`, but the handler
     * (`apps/api/src/routes/event/public/getByAuthor.ts`) destructures just
     * `page` and `pageSize` and silently discards the rest (HOS-375 NG-2).
     * Accepting them here would advertise filtering this endpoint does not do.
     *
     * @param params - Author UUID and optional pagination
     * @returns A paginated page of that author's events
     *
     * @example
     * ```ts
     * const result = await eventsApi.getByAuthor({ authorId, page: 2, pageSize: 12 });
     * ```
     */
    getByAuthor({
        authorId,
        page,
        pageSize
    }: {
        readonly authorId: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<EventPublic>>> {
        return apiClient.getList({
            path: `${BASE}/events/author/${authorId}`,
            params: { page, pageSize }
        });
    }
};

// --- Posts ---

/** Public post/blog API endpoints */
export const postsApi = {
    /** List posts with pagination and filters */
    list(params?: {
        page?: number;
        pageSize?: number;
        q?: string;
        sortBy?: string;
        sortOrder?: 'asc' | 'desc';
        category?: string;
        /**
         * Filter posts by multiple categories (comma-separated
         * `PostCategoryEnum` members, e.g. `'CULTURE,GASTRONOMY'`). When both
         * `category` and `categories` are present, the backend's array
         * takes precedence (HOS-96 US-2/US-9/US-10).
         */
        categories?: string;
        /** Filter posts by author UUID */
        authorId?: string;
        /** Filter posts by destination UUID (mapped server-side to `relatedDestinationId`). */
        destinationId?: string;
        /** Filter to featured posts only. */
        isFeatured?: boolean;
        /** Lower bound on `publishedAt` (ISO datetime). */
        publishedAfter?: string;
        /** Upper bound on `publishedAt` (ISO datetime). */
        publishedBefore?: string;
        /**
         * Filter posts by PostTag UUID(s).
         * Pass a single UUID or a comma-separated list.
         * Use postTagsApi.list() to resolve a slug → ID before calling this.
         *
         * @see SPEC-086 D-001, AC-F13
         */
        tags?: string;
        /**
         * HOS-103: opt in to the short-TTL SSR cache. Pass
         * `SSR_PUBLIC_CACHE_TTL_MS` ONLY from bounded call sites (the homepage
         * "latest posts" strip); never from the filterable blog listing.
         */
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<PostPublic>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/posts`, params: query, cacheTtlMs });
    },

    /** Get post by slug */
    getBySlug({ slug }: { slug: string }): Promise<ApiResult<PostPublic>> {
        return apiClient.get({ path: `${BASE}/posts/slug/${slug}` });
    },

    /** Get post by ID */
    getById({ id }: { id: string }): Promise<ApiResult<PostPublic>> {
        return apiClient.get({ path: `${BASE}/posts/${id}` });
    },

    /** Get featured posts */
    getFeatured(params?: {
        fromDate?: string;
        toDate?: string;
    }): Promise<ApiResult<PaginatedResponse<PostListItem>>> {
        return apiClient.getList({ path: `${BASE}/posts/featured`, params });
    },

    /** Get posts by category */
    getByCategory({
        category
    }: {
        category: string;
    }): Promise<ApiResult<PaginatedResponse<PostListItem>>> {
        return apiClient.getList({ path: `${BASE}/posts/category/${category}` });
    },

    /**
     * Get a lightweight summary for a post.
     *
     * @param params - Post ID to summarize
     * @returns Summary record with key fields only
     *
     * @example
     * ```ts
     * const result = await postsApi.getSummary({ id: 'post-uuid' });
     * ```
     */
    getSummary({ id }: { readonly id: string }): Promise<ApiResult<PostSummary>> {
        return apiClient.get({ path: `${BASE}/posts/${id}/summary` });
    },

    /**
     * Get posts related to a destination via the dedicated public endpoint.
     * The general `list({ destinationId })` filter does NOT do the same thing —
     * the related endpoint applies the relation graph rather than a flat filter.
     */
    getByRelatedDestination({
        destinationId
    }: {
        readonly destinationId: string;
    }): Promise<ApiResult<PaginatedResponse<PostListItem>>> {
        return apiClient.getList({
            path: `${BASE}/posts/related/destination/${destinationId}`
        });
    }
};

// --- Platform Stats ---

/** Shape returned by the platform stats endpoint */
interface PlatformStats {
    readonly accommodations: number;
    readonly destinations: number;
    readonly events: number;
    readonly posts: number;
    readonly reviews: number;
    /** Global accommodation rating average on a 0-5 scale (rounded to 2 decimals). */
    readonly averageRating: number;
    /** Recent reviewer avatar URLs for the public hero "social proof" overlay. */
    readonly recentReviewerAvatars: readonly string[];
}

/** Public platform stats API endpoints */
export const statsApi = {
    /** Get platform-wide aggregate counts */
    getPlatformStats(): Promise<ApiResult<PlatformStats>> {
        // HOS-103: requested on the homepage AND by the Footer on every page —
        // short-TTL SSR cache collapses all of that to one API hit per window.
        return apiClient.get({
            path: `${BASE}/stats`,
            cacheTtlMs: SSR_PUBLIC_CACHE_TTL_MS
        });
    }
};

// --- Conversations (Public) ---

/** Message item returned by guest thread endpoint */
export interface GuestMessageItem {
    readonly id: string;
    readonly body: string;
    readonly senderType: 'guest' | 'owner' | 'system';
    readonly createdAt: string;
}

/** Conversation data returned by guest thread endpoint */
export interface GuestConversationData {
    readonly id: string;
    readonly status: string;
    readonly accommodationName: string | null;
    readonly ownerName: string | null;
    readonly lastReadAtByOwner: string | null;
    readonly createdAt: string;
}

/** Response shape for GET /public/conversations/guest/:token */
export interface GuestThreadResponse {
    readonly conversation: GuestConversationData;
    readonly messages: readonly GuestMessageItem[];
    readonly hasMore: boolean;
}

/** Public conversations API endpoints (anonymous guest flows) */
export const publicConversationsApi = {
    /**
     * Initiate a new conversation as an anonymous guest.
     *
     * @param params - Guest info and accommodation ID + message
     * @returns Status of the initiation (pending_verification | resent | conflict)
     */
    initiate(params: {
        readonly accommodationId: string;
        readonly guestName: string;
        readonly guestEmail: string;
        readonly guestPhone?: string;
        readonly message: string;
        readonly checkIn?: string;
        readonly checkOut?: string;
        readonly guests?: number;
    }): Promise<
        ApiResult<{
            readonly status: 'pending_verification' | 'resent' | 'conflict';
            readonly conversationId?: string;
        }>
    > {
        return apiClient.post({ path: `${BASE}/conversations/initiate`, body: params });
    },

    /**
     * Request an access link to an existing conversation by email.
     * Always returns 200 with sent_if_exists (anti-enumeration).
     *
     * @param params - Email address to send the link to
     */
    requestAccess(params: {
        readonly email: string;
    }): Promise<ApiResult<{ readonly status: 'sent_if_exists' }>> {
        return apiClient.post({ path: `${BASE}/conversations/request-access`, body: params });
    },

    /**
     * Fetch an anonymous guest's conversation thread using a secure token.
     *
     * @param params - Token string and optional cursor/limit for pagination
     */
    getGuestThread(params: {
        readonly token: string;
        readonly cursor?: string;
        readonly limit?: number;
    }): Promise<ApiResult<GuestThreadResponse>> {
        const { token, ...rest } = params;
        return apiClient.get({
            path: `${BASE}/conversations/guest/${token}`,
            params: rest as Record<string, unknown>
        });
    },

    /**
     * Send a reply message as an anonymous guest.
     *
     * @param params - Token, message body
     * @returns The created message
     */
    sendGuestMessage(params: {
        readonly token: string;
        readonly body: string;
    }): Promise<ApiResult<GuestMessageItem>> {
        const { token, body } = params;
        return apiClient.post({
            path: `${BASE}/conversations/guest/${token}/messages`,
            body: { body }
        });
    }
};

// --- Users ---

/**
 * The author's social profiles as the public author payload carries them.
 *
 * Every key is optional and the whole object is absent unless the profile owner
 * opted in (HOS-375 §6.7), so a consumer must render only the keys actually
 * present — never a placeholder for a network the author left empty.
 */
export interface UserAuthorSocialNetworks {
    readonly facebook?: string;
    readonly instagram?: string;
    readonly twitter?: string;
    readonly linkedIn?: string;
    readonly tiktok?: string;
    readonly youtube?: string;
}

/** Minimal public profile returned by the user-by-slug endpoint. */
export interface UserAuthorPublic {
    readonly id: string;
    readonly displayName: string | null;
    readonly slug: string;
    readonly avatar: string | null;
    readonly bio: string | null;

    /**
     * `users.is_system_account` — `true` for a platform/service identity rather
     * than a person. Consumed by `evaluateAuthorIndexability` (HOS-375 §6.5
     * condition 1): a system account is never indexable, however complete its
     * profile is.
     */
    readonly isSystemAccount: boolean;

    /**
     * Present ONLY when the profile owner enabled
     * `settings.publicProfileShowSocialNetworks`. Absent — the key omitted, not
     * `null` — otherwise, so `author.socialNetworks` being falsy already means
     * "do not render the block".
     */
    readonly socialNetworks?: UserAuthorSocialNetworks;
}

/** Public user API endpoints */
export const usersApi = {
    /**
     * Get a minimal public profile for a user by their URL slug.
     * Used by the author page (/{lang}/autores/{slug}/).
     *
     * @param params - User URL slug
     * @returns Minimal public profile (id, displayName, slug, avatar, bio,
     *   isSystemAccount, plus socialNetworks when the owner opted in)
     *
     * @example
     * ```ts
     * const result = await usersApi.getBySlug({ slug: 'maria-garcia' });
     * if (result.ok) {
     *   console.log(result.data.displayName);
     * }
     * ```
     */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<UserAuthorPublic>> {
        return apiClient.get({ path: `${BASE}/users/by-slug/${slug}` });
    }
};

// --- Comments (Public — SPEC-165) ---

/**
 * A single approved comment returned by the public comment thread endpoint.
 * `createdAt` is a Date (parsed by the API client) — convert to ISO string
 * before passing to React islands via props.
 */
export interface CommentPublicItem {
    readonly id: string;
    /** Display name of the comment author. '[Usuario eliminado]' when account was deleted. */
    readonly authorName: string;
    readonly content: string;
    /** ISO 8601 date string as returned by the server. */
    readonly createdAt: string;
}

/**
 * Public comment API endpoints (no authentication required).
 * Supports both POST and EVENT entity types to enable re-use in T-015.
 */
export const commentsApi = {
    /**
     * List APPROVED comments for a post or event, oldest-first.
     *
     * Maps to:
     *   GET /api/v1/public/posts/:postId/comments   (entityType === 'POST')
     *   GET /api/v1/public/events/:eventId/comments (entityType === 'EVENT')
     *
     * Returns a paginated list; pass `page` / `pageSize` for subsequent pages.
     * The initial SSR load uses the defaults (page 1, pageSize 20).
     *
     * @param params - entity type, entity ID, pagination, and optional SSR cookie
     * @returns Paginated list of approved comments
     *
     * @example
     * ```ts
     * const result = await commentsApi.listByEntity({
     *   entityType: 'POST',
     *   entityId: post.id
     * });
     * if (result.ok) {
     *   const comments = result.data.items;
     * }
     * ```
     */
    listByEntity({
        entityType,
        entityId,
        page,
        pageSize
    }: {
        readonly entityType: 'POST' | 'EVENT';
        readonly entityId: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<CommentPublicItem>>> {
        const segment = entityType === 'EVENT' ? 'events' : 'posts';
        const params: Record<string, unknown> = {};
        if (page !== undefined) params.page = page;
        if (pageSize !== undefined) params.pageSize = pageSize;
        return apiClient.getList({
            path: `${BASE}/${segment}/${entityId}/comments`,
            params: Object.keys(params).length > 0 ? params : undefined
        });
    }
};

// --- User Bookmarks (Public count — no auth required) ---

/** Public user bookmarks API endpoints (no auth required) */
export const userBookmarksPublicApi = {
    /**
     * Get the total number of users who have bookmarked a specific entity.
     * Results are cached server-side for 60 seconds.
     *
     * @param params - Entity type and entity UUID
     * @returns The public bookmark count for the entity
     *
     * @example
     * ```ts
     * const result = await userBookmarksPublicApi.count({
     *   entityType: 'ACCOMMODATION',
     *   entityId: 'acc-uuid'
     * });
     * if (result.ok) console.log(result.data.count);
     * ```
     */
    count({
        entityType,
        entityId
    }: {
        readonly entityType:
            | 'ACCOMMODATION'
            | 'ATTRACTION'
            | 'DESTINATION'
            | 'EVENT'
            | 'EXPERIENCE'
            | 'VENUE'
            | 'POST';
        readonly entityId: string;
    }): Promise<ApiResult<{ readonly count: number }>> {
        return apiClient.get({
            path: `${BASE}/user-bookmarks/count`,
            params: { entityType, entityId }
        });
    }
};

// --- Contact ---

/** Contact form API endpoints */
export const contactApi = {
    /**
     * Submit a contact form with structured fields.
     *
     * @param params - Contact form fields including name, email, and message
     * @returns Whether the submission succeeded and a confirmation message
     *
     * @example
     * ```ts
     * const result = await contactApi.submit({
     *   firstName: 'Ana',
     *   lastName: 'García',
     *   email: 'ana@example.com',
     *   message: 'Hello!'
     * });
     * ```
     */
    submit({
        firstName,
        lastName,
        email,
        message,
        accommodationId,
        type
    }: {
        readonly firstName: string;
        readonly lastName: string;
        readonly email: string;
        readonly message: string;
        readonly accommodationId?: string;
        readonly type?: string;
    }): Promise<ApiResult<{ readonly success: boolean; readonly message: string }>> {
        return apiClient.post({
            path: `${BASE}/contact`,
            body: { firstName, lastName, email, message, accommodationId, type }
        });
    },

    /**
     * Send a contact message from the web contact page.
     *
     * Splits `name` on the first space into `firstName` / `lastName`.
     * The `subject` field is not forwarded to the API (included for logging only).
     *
     * @param params - Web contact form fields
     * @returns Whether the submission succeeded and a confirmation message
     *
     * @example
     * ```ts
     * const result = await contactApi.sendContactMessage({
     *   name: 'Ana García',
     *   email: 'ana@example.com',
     *   subject: 'Consulta',
     *   message: 'Hola, quería preguntar...'
     * });
     * ```
     */
    sendContactMessage({
        name,
        email,
        subject: _subject,
        message
    }: {
        readonly name: string;
        readonly email: string;
        readonly subject: string;
        readonly message: string;
    }): Promise<ApiResult<{ readonly success: boolean; readonly message: string }>> {
        const spaceIdx = name.indexOf(' ');
        const firstName = spaceIdx === -1 ? name : name.slice(0, spaceIdx);
        const lastName = spaceIdx === -1 ? '' : name.slice(spaceIdx + 1);
        return apiClient.post({
            path: `${BASE}/contact`,
            body: {
                firstName,
                lastName: lastName || firstName,
                email,
                message,
                type: 'general'
            }
        });
    }
};

/**
 * Response payload for the reset-password check endpoint (SPEC-118).
 *
 * Mirrors `ResetPasswordCheckResponse` exposed by `@repo/schemas` without
 * importing it directly here — the web app's `endpoints.ts` keeps types
 * local to avoid coupling pages to server-side schema modules.
 */
export type ResetPasswordCheckResult =
    | { readonly valid: true }
    | { readonly valid: false; readonly reason: 'expired' | 'invalid' };

/**
 * Authentication helper endpoints (public tier — no session required).
 *
 * Currently only the reset-password token check (SPEC-118). The bulk of the
 * auth surface is consumed via `@/lib/auth-client` (Better Auth client SDK);
 * this namespace covers the small set of Hospeda-specific auth helpers that
 * live on `/api/v1/public/auth/*`.
 */
export const authApi = {
    /**
     * Check whether a reset-password token is still usable, without consuming
     * it. Used by the SSR reset-password page to render an error state
     * instead of an empty form when the link is dead.
     *
     * @param params.token - The opaque reset-password token from the URL.
     * @returns `{ valid: true }` or `{ valid: false, reason }` on success;
     *   the result is wrapped in `ApiResult` for network/HTTP errors.
     */
    checkResetPasswordToken({
        token
    }: {
        readonly token: string;
    }): Promise<ApiResult<ResetPasswordCheckResult>> {
        return apiClient.get<ResetPasswordCheckResult>({
            path: `${BASE}/auth/reset-password/check`,
            params: { token }
        });
    }
};

// --- Venue (SPEC-239) ---

/** The owner's reply as the public review lists carry it (HOS-2707). Never the author or the moderation data. */
export interface ListingReviewReplyPublicItem {
    readonly content: string;
    readonly createdAt?: string | null;
    /** Non-null once the owner edited it, so the page can label it. */
    readonly editedAt?: string | null;
}

/**
 * Review item shape returned by GET /venues/:id/reviews.
 * The full shape is defined server-side (VenueReviewPublicSchema pick);
 * the web client only needs the fields actually rendered in the review list.
 */
export interface VenueReviewPublicItem {
    readonly id: string;
    /** The owner's publicly visible reply (HOS-2707); absent or null when there is none. */
    readonly reply?: ListingReviewReplyPublicItem | null;
    readonly title?: string | null;
    readonly content?: string | null;
    readonly averageRating?: number | null;
    /** The general star rating the reviewer chose; what review cards display (HOS-2082). */
    readonly overallRating?: number | null;
    readonly rating?: Record<string, number> | null;
    /** Public name and avatar of the author. */
    readonly user?: {
        readonly name: string | null;
        readonly image: string | null;
    } | null;
    readonly createdAt?: string | null;
}

function listingDiscoveryApi<Card>(collection: 'venues' | 'experiences') {
    return {
        /** Read similar public cards without forwarding session credentials. */
        getSimilar({ id, limit }: { readonly id: string; readonly limit?: number }) {
            return apiClient.get<readonly Card[]>({
                path: `${BASE}/${collection}/${encodeURIComponent(id)}/similar`,
                params: limit === undefined ? undefined : { limit }
            });
        },
        /** Read ranked public points of interest near a listing's pin. */
        getNearbyPois({ slug }: { readonly slug: string }) {
            return apiClient.get<{ readonly items: readonly NearbyPoi[] }>({
                path: `${BASE}/${collection}/${encodeURIComponent(slug)}/nearby-pois`
            });
        },
        /** Read a destination's highest rated public cards in rank order. */
        getTopRatedByDestination({ destinationId }: { readonly destinationId: string }) {
            return apiClient.get<{
                readonly data: readonly Card[];
                readonly pagination: PaginationMeta;
            }>({
                path: `${BASE}/${collection}/destination/${encodeURIComponent(destinationId)}/top-rated`
            });
        }
    };
}

/** Public venue API endpoints (SPEC-239 T-042..T-044). */
export const venueApi = {
    ...listingDiscoveryApi<VenuePublicListItem>('venues'),
    /** Read the public current promotions of one venue; does not forward cookies. */
    listPromotions({
        venueId
    }: {
        readonly venueId: string;
    }): Promise<ApiResult<{ readonly items: readonly VenuePromotionPublic[] }>> {
        return apiClient.get({ path: `${BASE}/venues/${venueId}/promotions` });
    },
    /**
     * List venue listings with pagination, search, sorting, and filters.
     *
     * GET /api/v1/public/venues
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly q?: string;
        readonly destinationId?: string;
        readonly type?: string;
        /**
         * Filter by one business line. The value is the internal catalog value
         * in English (`food`, `nightlife`); the Spanish slug lives only in the
         * web collection URL and is never sent to the API.
         */
        readonly businessLine?: PublicBusinessLine;
        readonly priceRange?: string;
        readonly isFeatured?: boolean;
        readonly minRating?: number;
        readonly maxRating?: number;
        readonly sortBy?: string;
        readonly sortOrder?: 'asc' | 'desc';
        /** Comma-separated amenity UUIDs the listing must ALL carry. */
        readonly amenities?: string;
        /**
         * Comma-separated feature UUIDs the listing must ALL carry. This is the
         * "apto" filter (HOS-1054): sin TACC, vegano, vegetariano, sin lactosa
         * and sin frutos secos are venue-scoped `features` catalog rows,
         * not columns of their own.
         */
        readonly features?: string;
        readonly includeAmenities?: boolean;
        readonly includeFeatures?: boolean;
        readonly cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<VenuePublic>>> {
        const { cacheTtlMs, ...query } = params ?? {};
        return apiClient.getList({ path: `${BASE}/venues`, params: query, cacheTtlMs });
    },

    /**
     * Get the filter values that have at least one published venue listing.
     *
     * The server scopes the answer to one business line when `businessLine` is
     * given and to the whole vertical otherwise, so the sidebar never offers a
     * filter that would return an empty collection (AC:6:11). The returned IDs
     * are crossed with the catalogs the page already displays.
     *
     * Deliberately NOT opted into the SSR cache: a render right after a venue
     * write could otherwise read the pre-purge options and freeze them into the
     * edge-cached page for the whole `catalog` TTL.
     *
     * GET /api/v1/public/venues/filter-options
     */
    getFilterOptions(params?: {
        readonly businessLine?: PublicBusinessLine;
    }): Promise<ApiResult<VenuePublicFilterOptions>> {
        return apiClient.get({ path: `${BASE}/venues/filter-options`, params });
    },

    /**
     * Get a single venue listing by its URL slug.
     *
     * GET /api/v1/public/venues/slug/:slug
     */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<VenuePublic>> {
        return apiClient.get({ path: `${BASE}/venues/slug/${slug}` });
    },

    /**
     * Get paginated reviews for a venue listing (with user info).
     *
     * GET /api/v1/public/venues/:id/reviews
     */
    getReviews({
        id,
        page,
        pageSize
    }: {
        readonly id: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<VenueReviewPublicItem>>> {
        return apiClient.getList({
            path: `${BASE}/venues/${id}/reviews`,
            params: { page, pageSize }
        });
    },

    /**
     * Get the FAQ list for a venue listing.
     *
     * GET /api/v1/public/venues/:id/faqs
     */
    async getFaqs({ id }: { readonly id: string }): Promise<ApiResult<ReadonlyArray<unknown>>> {
        // The route answers `data: { faqs }`; consumers read the list (HOS-962).
        const result = await apiClient.get<unknown>({ path: `${BASE}/venues/${id}/faqs` });
        return unwrapFaqListResult({ result });
    }
};

// --- Experiences (SPEC-240) ---

/**
 * Review item shape returned by GET /experiences/:id/reviews.
 * The web client only needs the fields actually rendered in the review list.
 */
export interface ExperienceReviewPublicItem {
    readonly id: string;
    /** The owner's publicly visible reply (HOS-2707); absent or null when there is none. */
    readonly reply?: ListingReviewReplyPublicItem | null;
    readonly title?: string | null;
    readonly content?: string | null;
    readonly averageRating?: number | null;
    /** The general star rating the reviewer chose; what review cards display (HOS-2082). */
    readonly overallRating?: number | null;
    readonly rating?: Record<string, number> | null;
    readonly user?: { readonly name: string | null; readonly image: string | null } | null;
    readonly createdAt?: string | null;
}

/** Public experience API endpoints (SPEC-240 T-019). */
export const experiencesApi = {
    ...listingDiscoveryApi<ExperiencePublicListItem>('experiences'),
    /**
     * List experience listings with pagination, search, sorting, and filters.
     *
     * GET /api/v1/public/experiences
     */
    list(
        params?: ExperienceListParams
    ): Promise<ApiResult<PaginatedResponse<Record<string, unknown>>>> {
        return apiClient.getList({ path: `${BASE}/experiences`, params });
    },

    /**
     * Get the amenity and feature ids held by at least one published
     * experience, so the sidebar never offers a filter with no results (HOS-2085).
     *
     * Deliberately NOT opted into the SSR cache, like the venue equivalent: a
     * render right after an experience write could otherwise read the pre-purge
     * options and freeze them into the edge-cached page.
     *
     * GET /api/v1/public/experiences/filter-options
     */
    getFilterOptions(): Promise<ApiResult<ExperiencePublicFilterOptions>> {
        return apiClient.get({ path: `${BASE}/experiences/filter-options` });
    },

    /**
     * Get a single experience listing by its URL slug.
     *
     * GET /api/v1/public/experiences/slug/:slug
     */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.get({ path: `${BASE}/experiences/slug/${slug}` });
    },

    /**
     * Get paginated reviews for an experience listing (with user info).
     *
     * GET /api/v1/public/experiences/:id/reviews
     */
    getReviews({
        id,
        page,
        pageSize
    }: {
        readonly id: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<ExperienceReviewPublicItem>>> {
        return apiClient.getList({
            path: `${BASE}/experiences/${id}/reviews`,
            params: { page, pageSize }
        });
    },

    /**
     * Get the FAQ list for an experience listing.
     *
     * GET /api/v1/public/experiences/:id/faqs
     */
    async getFaqs({ id }: { readonly id: string }): Promise<ApiResult<ReadonlyArray<unknown>>> {
        // The route answers `data: { faqs }`; consumers read the list (HOS-962).
        const result = await apiClient.get<unknown>({ path: `${BASE}/experiences/${id}/faqs` });
        return unwrapFaqListResult({ result });
    }
};

// --- Alliance lead (HOS-277) ---

/**
 * Alliance lead submission — wraps the honeypot field so the caller does
 * not need to know the field name.
 *
 * The server silently returns 200 on honeypot rejection, so the success
 * path is indistinguishable from a real submission to bots.
 */
export type AllianceLeadSubmitBody = AllianceLeadCreateInput & {
    /** Honeypot field — must be sent as empty string by real users. */
    readonly _hp?: string;
};

/** Public alliance lead API endpoints (HOS-277). */
export const allianceLeadApi = {
    /**
     * Submit an "aliados" lead (partner, sponsor, editor, service_provider).
     *
     * POST /api/v1/public/alliance/leads
     *
     * Always include `_hp: ''` in the body — the server silently drops
     * submissions where `_hp` is non-empty (honeypot spam guard).
     */
    submit(body: AllianceLeadSubmitBody): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.post({ path: `${BASE}/alliance/leads`, body });
    }
};

/** Request body accepted by the public Partner application endpoint (AC:V7:15). */
export type PartnerApplicationSubmitBody = (typeof PartnerApplicationSubmitSchema)['_input'];

/** Public Partner application API (AC:V7:15). */
export const partnerApplicationApi = {
    /**
     * Submit a Partner application with session credentials so an unverified account is rejected
     * before an application is created (AC:V8b:5).
     */
    submit(body: PartnerApplicationSubmitBody): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({ path: `${BASE}/partner-applications`, body });
    }
};

/** Token-bound public Partner claim entry API. */
export const partnerClaimsPublicApi = {
    /** Looks up the mailbox for a valid Partner claim link. */
    lookup(body: {
        readonly partnerId: string;
        readonly secret: string;
    }): Promise<ApiResult<{ email: string; accountExists: boolean }>> {
        return apiClient.post({ path: `${BASE}/partner-claims/lookup`, body });
    },
    /** Creates a verified mailbox account and claims its Partner. */
    signUp(body: {
        readonly partnerId: string;
        readonly secret: string;
        readonly password: string;
        readonly newsletterOptIn?: boolean;
        readonly newsletterLocale?: 'es' | 'en' | 'pt';
    }): Promise<ApiResult<{ claimed: true; partnerId: string; email: string }>> {
        return apiClient.post({ path: `${BASE}/partner-claims/signup`, body });
    }
};

// --- Owner Promotions (SPEC-285) ---

/**
 * Public shape for a single owner promotion returned by the list endpoint.
 *
 * `discountValue` semantics by type:
 *  - `percentage`: plain integer (e.g. 20 → 20 %)
 *  - `fixed`: integer in ARS centavos (e.g. 5000 → $50)
 *  - `free_night`: integer count of free nights
 */
export interface OwnerPromotionPublicItem {
    readonly id: string;
    readonly slug: string;
    /** Target kind (HOS-2270). */
    readonly entityType: 'accommodation' | 'venue' | 'experience';
    /** Null for an owner-wide accommodation promotion (all of the owner's accommodations). */
    readonly entityId: string | null;
    readonly title: string;
    readonly description?: string | null;
    readonly discountType: 'percentage' | 'fixed' | 'free_night';
    readonly discountValue: number;
    readonly minNights?: number | null;
    readonly validFrom: string;
    readonly validUntil?: string | null;
}

/**
 * Public owner-promotions API endpoints (SPEC-285).
 *
 * The API resolves owner-wide promotions (no target) server-side when an
 * target `entityId` is provided — the client only passes the target pair.
 */
export const ownerPromotionsApi = {
    /**
     * List active promotions for an accommodation, including owner-wide
     * promotions resolved via the accommodation's owner.
     *
     * Maps to: GET /api/v1/public/owner-promotions?entityType=accommodation&entityId=:id
     *
     * Graceful degradation: returns an empty list on any fetch / HTTP error.
     *
     * @param params - The accommodation UUID
     * @returns Paginated list of active public promotions
     *
     * @example
     * ```ts
     * const result = await ownerPromotionsApi.listByAccommodation({ accommodationId: 'acc-uuid' });
     * if (result.ok) {
     *   const promos = result.data.items;
     * }
     * ```
     */
    listByAccommodation({
        accommodationId
    }: {
        readonly accommodationId: string;
    }): Promise<ApiResult<PaginatedResponse<OwnerPromotionPublicItem>>> {
        return apiClient.getList({
            path: `${BASE}/owner-promotions`,
            params: { entityType: 'accommodation', entityId: accommodationId }
        });
    }
};

/**
 * Partner public API endpoints.
 */
export const partnerApi = {
    /**
     * List active partners with pagination.
     *
     * GET /api/v1/public/partners
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<PartnerPublic>>> {
        return apiClient.getList({ path: `${BASE}/partners`, params });
    },

    /**
     * One gold partner's public detail payload.
     *
     * GET /api/v1/public/partners/{slug}
     *
     * The caller MUST distinguish the two failure statuses rather than treating
     * any error as "missing" (HOS-294 D-3b):
     *
     * - `error.status === 410` — the page was published and is retired. The
     *   page propagates 410 so crawlers deindex it.
     * - `error.status === 404` — this URL was never served (a silver partner,
     *   or no such row).
     *
     * Both are normal outcomes, not faults. `ApiError` already carries `status`,
     * so no extra plumbing is needed here — only the discipline of reading it,
     * the same way `alojamientos/[slug].astro` propagates 410 for soft-deleted
     * accommodations.
     */
    getBySlug(slug: string): Promise<ApiResult<PartnerPublic>> {
        return apiClient.get({ path: `${BASE}/partners/${encodeURIComponent(slug)}` });
    }
};

// --- QR codes (HOS-981) ---

/** Public QR-code API endpoints. */
export const qrApi = {
    /**
     * Resolve a printed slug to its current target, recording the scan.
     *
     * GET /api/v1/public/qr/{slug}
     *
     * Deliberately NOT opted into the SSR cache (`cacheTtlMs` is never passed):
     * the call has a side effect — it is what counts the scan — and the target
     * it returns is editable at any moment, which is the entire reason a printed
     * code points at a slug instead of at the destination.
     *
     * Every reason a slug does not resolve — unknown, retired, soft-deleted or
     * malformed — comes back as the same 404. The caller has nothing to
     * distinguish and must not try to.
     *
     * ## Why this one forwards headers (HOS-1141)
     *
     * The scan row records what the SCANNER's client is, and this call is made
     * server-to-server: without forwarding, the only user agent the API would
     * ever see is the web server's own `fetch`, and every scan in the table
     * would describe the same machine. The three headers below are the whole
     * "where from" the row can honestly carry:
     *
     * - `user-agent` and `accept-language` become the device, OS and language.
     * - `cookie` is what lets the API resolve a signed-in scanner into
     *   `user_id`. It is forwarded rather than the caller passing a user id,
     *   because an id supplied over the wire is a claim; a cookie the API
     *   validates itself is a fact.
     *
     * Passing a cookie also keeps the call out of the SSR cache by a SECOND,
     * independent mechanism (`request()`'s `cacheable` guard excludes any
     * request carrying one) — belt and braces over the missing `cacheTtlMs`,
     * because a cached resolution is a scan that was never counted.
     *
     * @param input - Options object (RO-RO).
     * @param input.slug - The slug read off the printed code.
     * @param input.userAgent - The scanner's `User-Agent`, when the caller has
     *   one. Omitted rather than faked when it does not.
     * @param input.acceptLanguage - The scanner's `Accept-Language`.
     * @param input.cookieHeader - The scanner's raw `Cookie` header.
     */
    resolve(input: {
        slug: string;
        userAgent?: string | null;
        acceptLanguage?: string | null;
        cookieHeader?: string | null;
    }): Promise<ApiResult<QrCodeResolution>> {
        const headers: Record<string, string> = {};
        if (input.userAgent) headers['user-agent'] = input.userAgent;
        if (input.acceptLanguage) headers['accept-language'] = input.acceptLanguage;

        return apiClient.get({
            path: `${BASE}/qr/${encodeURIComponent(input.slug)}`,
            headers,
            cookieHeader: input.cookieHeader ?? undefined
        });
    }
};
