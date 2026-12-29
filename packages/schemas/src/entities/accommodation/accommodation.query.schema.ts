import { z } from 'zod';
import {
    HttpPaginationSchema,
    HttpQueryFields,
    HttpSortingSchema
} from '../../api/http/base-http.schema.js';
import { createAverageRatingField } from '../../common/helpers.schema.js';
import { ApproximateLocationSchema } from '../../common/location.schema.js';
import { BaseSearchSchema, PaginationResultSchema } from '../../common/pagination.schema.js';
import { ACCOMMODATION_FAMILY_FILTERS } from '../../enums/accommodation-family.enum.js';
import { AccommodationTypeEnumSchema, PriceCurrencyEnumSchema } from '../../enums/index.js';
import { applyOpenApiMetadata } from '../../utils/openapi.utils.js';
import { createSearchMetadata } from '../../utils/openapi-metadata.factory.js';
import { CityDestinationRefSchema } from '../destination/destination.refs.schema.js';
import { AccommodationLocationReadSchema } from './accommodation.location.schema.js';
import { AccommodationReadSchema } from './accommodation.schema.js';
import { AccommodationPriceReadSchema } from './subtypes/accommodation.price.schema.js';

/**
 * Accommodation Query Schemas - Standardized Implementation
 *
 * This file contains all schemas related to querying accommodations following the unified standard:
 * - Pagination: page/pageSize pattern
 * - Sorting: sortBy/sortOrder with 'asc'/'desc' values
 * - Search: 'q' field for text search
 * - Filters: entity-specific filters
 */

// ============================================================================
// FILTER SCHEMAS
// ============================================================================

/**
 * Schema for accommodation-specific filters
 */
export const AccommodationFiltersSchema = z.object({
    // Basic filters
    type: AccommodationTypeEnumSchema.optional(),
    types: z.array(z.string()).optional(),
    isFeatured: z.boolean().optional(),

    // Price range filters
    minPrice: z.number().min(0).optional(),
    maxPrice: z.number().min(0).optional(),
    currency: PriceCurrencyEnumSchema.optional(),

    // Date filters
    createdAfter: z.date().optional(),
    createdBefore: z.date().optional(),

    // Location filters
    destinationId: z.string().uuid().optional(),
    destinationIds: z.array(z.string()).optional(),
    /**
     * HOS-3154: restrict to the subtree of this destination (the ancestor
     * included). AND-ed with `destinationId`, so both together are their
     * intersection.
     */
    ancestorId: z.string().uuid().optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    radius: z.number().positive().optional(), // in kilometers
    /**
     * HOS-113 §6.2 — "near POI" proximity search. Resolved server-side to
     * the point of interest's `{ lat, long }`, which then feeds the existing
     * `latitude`/`longitude`/`radius` geo path (NG-2 — no new distance SQL).
     * Mutually exclusive with `poiSlug` (400 if both are provided — HOS-113
     * T-034). When resolved, the POI's coordinates take precedence over any
     * explicit `latitude`/`longitude` also present in the same request.
     */
    poiId: z.string().uuid().optional(),
    /** HOS-113 §6.2 — slug form of `poiId`. See `poiId` for precedence rules. */
    poiSlug: z.string().min(1).max(100).optional(),

    // Capacity filters
    minGuests: z.number().int().min(1).optional(),
    maxGuests: z.number().int().min(1).optional(),
    minBedrooms: z.number().int().min(0).optional(),
    maxBedrooms: z.number().int().min(0).optional(),
    minBathrooms: z.number().int().min(0).optional(),
    maxBathrooms: z.number().int().min(0).optional(),

    // Rating filters
    minRating: z.number().min(0).max(5).optional(),
    maxRating: z.number().min(0).max(5).optional(),

    // Amenities filter
    amenities: z.array(z.string().uuid()).optional(),

    // Owner filter
    ownerId: z.string().uuid().optional(),

    // Availability filters
    checkIn: z.date().optional(),
    checkOut: z.date().optional()
});

// Type: Filters
export type AccommodationFilters = z.infer<typeof AccommodationFiltersSchema>;

// ============================================================================
// SEARCH SCHEMAS
// ============================================================================

/**
 * Standard accommodation search schema
 */
export const AccommodationSearchSchema = BaseSearchSchema.extend({
    // Entity-specific filters
    type: AccommodationTypeEnumSchema.optional(),
    types: z.array(z.string()).optional(),
    /** HOS-55: common listings only, or complexes and hotels only. Absent: all. */
    family: z.enum(ACCOMMODATION_FAMILY_FILTERS).optional(),
    isFeatured: z.boolean().optional(),
    minPrice: z.number().min(0).optional(),
    maxPrice: z.number().min(0).optional(),
    currency: PriceCurrencyEnumSchema.optional(),
    createdAfter: z.date().optional(),
    createdBefore: z.date().optional(),
    destinationId: z.string().uuid().optional(),
    destinationIds: z.array(z.string()).optional(),
    /**
     * HOS-3154: restrict to the subtree of this destination (the ancestor
     * included). AND-ed with `destinationId`, so both together are their
     * intersection.
     */
    ancestorId: z.string().uuid().optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    radius: z.number().positive().optional(),
    /**
     * HOS-113 §6.2 — "near POI" proximity search. See `AccommodationFiltersSchema.poiId`
     * for the full precedence/mutual-exclusion contract.
     */
    poiId: z.string().uuid().optional(),
    /** HOS-113 §6.2 — slug form of `poiId`. */
    poiSlug: z.string().min(1).max(100).optional(),
    // SPEC-097 — Viewport bbox filter for listing maps. Backend applies on
    // EXACT coords server-side so the count is precise; the response payload
    // still only exposes `approximateLocation` for public visitors.
    bboxNorth: z.number().min(-90).max(90).optional(),
    bboxSouth: z.number().min(-90).max(90).optional(),
    bboxEast: z.number().min(-180).max(180).optional(),
    bboxWest: z.number().min(-180).max(180).optional(),
    minGuests: z.number().int().min(1).optional(),
    maxGuests: z.number().int().min(1).optional(),
    minBedrooms: z.number().int().min(0).optional(),
    maxBedrooms: z.number().int().min(0).optional(),
    minBathrooms: z.number().int().min(0).optional(),
    maxBathrooms: z.number().int().min(0).optional(),
    minRating: z.number().min(0).max(5).optional(),
    maxRating: z.number().min(0).max(5).optional(),
    /**
     * Include listings without a price (HOS-2017). Absent or `true` is a no-op;
     * `false` excludes rows whose `price` JSONB or `price->>'price'` is null.
     */
    includeNoPrice: z.boolean().optional(),
    /**
     * Include listings without reviews (HOS-2017). Absent or `true` is a no-op;
     * `false` excludes rows with `reviewsCount = 0` (the column is NOT NULL,
     * default 0, and is the source of truth for the review count).
     */
    includeNoReviews: z.boolean().optional(),
    amenities: z.array(z.string().uuid()).optional(),
    features: z.array(z.string().uuid()).optional(),
    /**
     * "Has ANY of these amenities" groups. OR within each inner array, AND
     * across groups. Mirror of the boolean shortcuts exposed by HTTP
     * (`hasWifi`, `hasPool`, `hasParking`, `allowsPets`) which the service
     * resolves to canonical amenity IDs — including slug variants like
     * `pool` + `heated_pool` so the toggle reads as "has some kind of pool".
     */
    anyAmenityGroups: z.array(z.array(z.string().uuid())).optional(),
    /**
     * "Pets allowed" (HOS-2060). Matches a listing whose `policies.pets.admission`
     * is one of `LISTING_PETS_ALLOWED_ADMISSIONS` (`yes`, `on_request`). The
     * policy is the only source: pets are a house rule, not an amenity. Only
     * `true` filters; absent or `false` is a no-op, like the other boolean
     * shortcuts.
     */
    allowsPets: z.boolean().optional(),
    /**
     * Opt-in projection flag: include the accommodation's amenities as a
     * relation array on each row of the search result. Off by default to
     * keep the public listing query cheap; turn on only for views that
     * actually render amenity badges/icons on the cards.
     */
    includeAmenities: z.boolean().optional(),
    /**
     * Opt-in projection flag: include the accommodation's features as a
     * relation array on each row of the search result. Off by default for
     * the same reason as `includeAmenities`.
     */
    includeFeatures: z.boolean().optional(),
    ownerId: z.string().uuid().optional(),
    checkIn: z.date().optional(),
    checkOut: z.date().optional()
});

// Type: Search Input
export type AccommodationSearch = z.infer<typeof AccommodationSearchSchema>;
export type AccommodationSearchInput = z.infer<typeof AccommodationSearchSchema>;

/**
 * Standard accommodation search result schema
 */
export const AccommodationSearchResultSchema = PaginationResultSchema(AccommodationReadSchema);

// Type: Search Result
export type AccommodationSearchResult = z.infer<typeof AccommodationSearchResultSchema>;

// ============================================================================
// HTTP-COMPATIBLE SCHEMAS
// ============================================================================

/**
 * HTTP-compatible accommodation search schema with query string coercion
 * Converts string query parameters to appropriate types for web requests.
 *
 * @deprecated Use `AccommodationSearchHttpSchema` from `./accommodation.http.schema.ts`
 * instead. That schema is the one wired to the current public list route, supports
 * `features`, `sorts`, `featuredFirst`, and has a compile-time contract with
 * `httpToDomainAccommodationSearch`. This schema has zero external consumers and is
 * preserved only to avoid breaking an inferred re-export chain; it is a removal
 * candidate in a follow-up cleanup.
 */
export const HttpAccommodationSearchSchema = HttpPaginationSchema.safeExtend(
    HttpSortingSchema.shape
).extend({
    // Search
    q: z.string().optional(),

    // Basic filters
    type: AccommodationTypeEnumSchema.optional(),
    isFeatured: HttpQueryFields.isFeatured(),

    // Price filters with coercion
    minPrice: HttpQueryFields.minPrice(),
    maxPrice: HttpQueryFields.maxPrice(),
    currency: PriceCurrencyEnumSchema.optional(),

    // Date filters with coercion
    createdAfter: HttpQueryFields.createdAfter(),
    createdBefore: HttpQueryFields.createdBefore(),
    checkIn: HttpQueryFields.checkIn(),
    checkOut: HttpQueryFields.checkOut(),

    // Location filters
    destinationId: z.string().uuid().optional(),
    latitude: HttpQueryFields.latitude(),
    longitude: HttpQueryFields.longitude(),
    radius: HttpQueryFields.radius(),

    // Capacity filters with coercion
    minGuests: HttpQueryFields.minGuests(),
    maxGuests: HttpQueryFields.maxGuests(),
    minBedrooms: HttpQueryFields.minBedrooms(),
    maxBedrooms: HttpQueryFields.maxBedrooms(),
    minBathrooms: HttpQueryFields.minBathrooms(),
    maxBathrooms: HttpQueryFields.maxBathrooms(),

    // Rating filters with coercion
    minRating: HttpQueryFields.minRating(),
    maxRating: HttpQueryFields.maxRating(),

    // Array filters (comma-separated)
    amenities: z
        .string()
        .transform((val) => val.split(',').filter(Boolean))
        .optional(),

    // UUID filters
    ownerId: z.string().uuid().optional()
});

export type HttpAccommodationSearch = z.infer<typeof HttpAccommodationSearchSchema>;

// ============================================================================
// OPENAPI METADATA
// ============================================================================

/**
 * Accommodation search schema with OpenAPI metadata applied.
 *
 * @deprecated Built on top of the deprecated `HttpAccommodationSearchSchema`;
 * use `AccommodationSearchHttpSchema` from `./accommodation.http.schema.ts`
 * instead. This export has zero external consumers and is a removal candidate
 * in a follow-up cleanup.
 */
export const AccommodationSearchSchemaWithMetadata = applyOpenApiMetadata(
    HttpAccommodationSearchSchema,
    createSearchMetadata({
        entityName: 'Accommodation',
        entityNameLower: 'accommodations',
        exampleQuery: 'beachfront villa',
        fields: {
            type: {
                description: 'Filter by accommodation type',
                example: 'villa'
            },
            minPrice: {
                description: 'Minimum price per night',
                example: 100
            },
            maxPrice: {
                description: 'Maximum price per night',
                example: 500
            },
            destinationId: {
                description: 'Filter by destination UUID',
                example: '123e4567-e89b-12d3-a456-426614174000'
            },
            minGuests: {
                description: 'Minimum guest capacity',
                example: 2
            },
            maxGuests: {
                description: 'Maximum guest capacity',
                example: 8
            },
            minRating: {
                description: 'Minimum average rating',
                example: 4.0
            },
            amenities: {
                description: 'Comma-separated list of required amenity IDs',
                example: 'pool,wifi,parking'
            }
        }
    })
);

// ============================================================================
// LIST ITEM SCHEMA
// ============================================================================

/**
 * Schema for accommodation list items (public-safe fields)
 */
export const AccommodationListItemSchema = AccommodationReadSchema.pick({
    id: true,
    name: true,
    slug: true,
    summary: true,
    type: true,
    description: true,
    price: true,
    location: true,
    media: true,
    ownerId: true,
    createdAt: true,
    updatedAt: true
}).extend({
    // HOS-1748 / HOS-1770 / HOS-190 / SPEC-143 Finding #9: the admin client re-validates
    // the list response with this schema; it must accept every value
    // `AccommodationAdminSchema` accepts for these fields.
    summary: z.string(),
    description: z.string(),
    name: z.string(),
    price: AccommodationPriceReadSchema.nullish(),
    location: AccommodationLocationReadSchema.nullish(),
    /** Featured state, derived from `featuredByEntitlement` (HOS-1419). */
    isFeatured: z.boolean().optional(),
    // Explicitly make review fields optional since they might not be present in list responses
    reviewsCount: z.number().int().min(0).default(0).optional(),
    averageRating: createAverageRatingField({ optional: true, default: 0 })
});

// Type: List Item
export type AccommodationListItem = z.infer<typeof AccommodationListItemSchema>;

/**
 * Schema for accommodation summary (essential fields only)
 */
export const AccommodationSummarySchema = AccommodationReadSchema.pick({
    id: true,
    name: true,
    slug: true,
    summary: true, // Add summary field since it's needed for accommodation summary
    type: true,
    price: true,
    location: true,
    media: true,
    ownerId: true
}).extend({
    /** Featured state, derived from `featuredByEntitlement` (HOS-1419). */
    isFeatured: z.boolean().optional(),
    // Explicitly make review fields optional since they might not be present in summary responses
    reviewsCount: z.number().int().min(0).default(0).optional(),
    averageRating: createAverageRatingField({ optional: true, default: 0 }),
    /** SPEC-097 — Privacy-aware obfuscated coordinates for public listing maps. */
    approximateLocation: ApproximateLocationSchema.optional(),
    /**
     * City projection of the linked destination (SPEC-095), same shape as the
     * `cityDestination` field on the list/detail access schemas. Added for
     * HOS-85: the comparison matrix needs the accommodation's city, which is
     * NOT stored on `location` — it only exists via the `destination` relation.
     */
    cityDestination: CityDestinationRefSchema.optional()
});
// Type: Summary
export type AccommodationSummary = z.infer<typeof AccommodationSummarySchema>;

// Essential schemas that are actually used
export const AccommodationStatsSchema = z.object({
    total: z.number(),
    totalFeatured: z.number(),
    averagePrice: z.number().optional(),
    averageRating: createAverageRatingField({ optional: true }),
    totalByType: z.record(z.string(), z.number())
});
export type AccommodationStats = z.infer<typeof AccommodationStatsSchema>;

export const AccommodationSummaryParamsSchema = z.object({
    id: z.string().uuid()
});
export type AccommodationSummaryParams = z.infer<typeof AccommodationSummaryParamsSchema>;

// Wrapper schema for getSummary method
export const AccommodationSummaryWrapperSchema = z.object({
    accommodation: AccommodationSummarySchema.nullable()
});
export type AccommodationSummaryWrapper = z.infer<typeof AccommodationSummaryWrapperSchema>;

export const AccommodationTopRatedOutputSchema = AccommodationSearchResultSchema;
export const AccommodationTopRatedParamsSchema = z.object({
    pageSize: z.number().int().min(1).max(100).default(10),
    destinationId: z.string().uuid().optional()
});
export type AccommodationTopRatedParams = z.infer<typeof AccommodationTopRatedParamsSchema>;

export const AccommodationByDestinationParamsSchema = z.object({
    destinationId: z.string().uuid(),
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    /** HOS-55: common listings only, or complexes and hotels only. Absent: all. */
    family: z.enum(ACCOMMODATION_FAMILY_FILTERS).optional()
});
export type AccommodationByDestinationParams = z.infer<
    typeof AccommodationByDestinationParamsSchema
>;

// Mini schemas for related entities (these should ideally be imported from their respective files)
export const DestinationMiniSchema = z.object({
    id: z.string().uuid(),
    name: z.string(),
    slug: z.string(),
    country: z.string().length(2),
    city: z.string().optional()
});

export const UserMiniSchema = z.object({
    id: z.string().uuid(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    email: z.string().email(),
    avatar: z.string().url().optional()
});

// ============================================================================
// WRAPPER SCHEMAS FOR CONSISTENCY
// ============================================================================

/**
 * Wrapper schema for accommodation lists (non-paginated)
 * Provides consistent format for array responses
 */
export const AccommodationListWrapperSchema = z.object({
    accommodations: z.array(AccommodationReadSchema)
});
export type AccommodationListWrapper = z.infer<typeof AccommodationListWrapperSchema>;

/**
 * Wrapper schema for accommodation stats
 * Provides consistent format for stats responses
 */
export const AccommodationStatsWrapperSchema = z.object({
    stats: AccommodationStatsSchema
});
export type AccommodationStatsWrapper = z.infer<typeof AccommodationStatsWrapperSchema>;
