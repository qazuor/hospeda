/**
 * @file accommodation-search-filters.ts
 * @description The ONE place the accommodation listing's WHERE clause is built.
 *
 * `AccommodationModel.search`, `.searchWithRelations` and `.countByFilters` used
 * to each carry a private copy of this chain. A filter wired into two of the
 * three answered 200 and silently ignored the third (HOS-1898 `isFeatured`,
 * HOS-1922 `isAvailable`/`city`/`country`). All three now call
 * {@link buildAccommodationSearchConditions}, so a filter is wired once or not
 * at all.
 *
 * {@link ACCOMMODATION_SEARCH_FILTER_HANDLING} is the compile-time ledger: it is
 * a `Record` over every key of `AccommodationSearchInput`, so adding a param to
 * the search schema fails typecheck until someone says where it is handled. The
 * companion test renders SQL to check that each claim is true.
 *
 * The SQL clause builders themselves live in
 * `accommodation-search-filter-clauses.ts`; this file decides which apply.
 *
 * Lives under `models/`, not `utils/`: it imports dbschemas (see the note in
 * `venue-catalog-filters.ts` about the schema-free utils barrel).
 */

import type { AccommodationSearchInput } from '@repo/schemas';
import { AccommodationTypeEnum, PriceCurrencyEnum } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { and, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { safeIlike } from '../../utils/drizzle-helpers.ts';
import { buildDestinationSubtreeCondition } from '../destination/destination-subtree.ts';
import {
    buildAllowsPetsClause,
    buildAmenityIntersectionClause,
    buildAnyAmenityClause,
    buildBasePriceConditions,
    buildFeatureIntersectionClause,
    buildGeoRadiusClause,
    buildOccupancyAvailabilityClause
} from './accommodation-search-filter-clauses.ts';
import { buildUnitGroupMatchClause } from './unit-group-match-clause.ts';

/**
 * Search input plus the server-side-only `publishedOnly` switch.
 *
 * HOS-1641 (V6.9b): `publishedOnly` restricts to `publicationStatus = PUBLISHED`,
 * the only state anybody but the owner or the admin may see (AC:V5:5).
 */
export type AccommodationSearchFilterInput = AccommodationSearchInput & {
    readonly publishedOnly?: boolean;
};

/** `extraInfo` JSONB integer bounds: schema param, JSONB key, comparison. */
const EXTRA_INFO_BOUNDS = [
    ['minGuests', 'capacity', '>='],
    ['maxGuests', 'capacity', '<='],
    ['minBedrooms', 'bedrooms', '>='],
    ['maxBedrooms', 'bedrooms', '<='],
    ['minBathrooms', 'bathrooms', '>='],
    ['maxBathrooms', 'bathrooms', '<=']
] as const;

/**
 * The conditions that describe the place a guest sleeps in, read from the
 * listing's own columns. They judge common (`SINGLE`) listings only: a complex or
 * hotel is judged by its units, in `buildUnitGroupMatchClause`.
 */
function buildSingleListingConditions(params: AccommodationSearchFilterInput): SQL<unknown>[] {
    const clauses: SQL<unknown>[] = [...buildBasePriceConditions(params.minPrice, params.maxPrice)];
    if (params.currency) {
        // H-167: stored accommodation prices default to ARS. Treat legacy JSONB
        // prices without an explicit currency as ARS, matching the write contract.
        clauses.push(
            sql`COALESCE(${accommodations.price}->>'currency', 'ARS') = ${params.currency}`
        );
    }
    for (const [param, key, operator] of EXTRA_INFO_BOUNDS) {
        const value = params[param];
        if (value !== undefined) {
            clauses.push(
                sql`(${accommodations.extraInfo}->>${sql.raw(`'${key}'`)})::int ${sql.raw(operator)} ${value}`
            );
        }
    }
    // HOS-2017: only an explicit `false` filters. A listing "has a price" when
    // the JSONB base price is present.
    if (params.includeNoPrice === false) {
        clauses.push(sql`(${accommodations.price}->>'price') IS NOT NULL`);
    }
    if (params.amenities && params.amenities.length > 0) {
        // Intersection semantics: accommodation must have ALL provided amenity IDs.
        clauses.push(buildAmenityIntersectionClause(params.amenities));
    }
    if (params.anyAmenityGroups && params.anyAmenityGroups.length > 0) {
        // OR within each inner array (any variant counts), AND across groups
        // (each toggle is enforced independently). An empty inner array means
        // "the toggle was active but none of its canonical slugs exist in the
        // catalog" — match nothing, not everything.
        for (const group of params.anyAmenityGroups) {
            clauses.push(group.length === 0 ? sql<unknown>`FALSE` : buildAnyAmenityClause(group));
        }
    }
    // HOS-43 — occupancy availability. Needs BOTH dates; a lone checkIn or
    // checkOut is ignored so pre-HOS-43 callers keep working.
    if (params.checkIn && params.checkOut) {
        clauses.push(buildOccupancyAvailabilityClause(params.checkIn, params.checkOut));
    }

    return clauses;
}

/**
 * Builds every WHERE condition of the accommodation listing, soft-delete first.
 * Shared by `search`, `searchWithRelations` and `countByFilters` so the page and
 * its total can never disagree about which filters apply.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.params - Search input, optionally with `publishedOnly`.
 * @returns The conditions to `and(...)` together.
 */
export function buildAccommodationSearchConditions({
    params
}: {
    readonly params: AccommodationSearchFilterInput;
}): SQL<unknown>[] {
    const clauses: SQL<unknown>[] = [isNull(accommodations.deletedAt)];

    if (params.ownerId) {
        clauses.push(eq(accommodations.ownerId, params.ownerId));
    }
    if (params.types && params.types.length > 0) {
        clauses.push(
            inArray(accommodations.type, params.types as (typeof accommodations.type._.data)[])
        );
    } else if (params.type) {
        clauses.push(eq(accommodations.type, params.type));
    }
    // HOS-55: `MULTI` groups the complexes and the hotels.
    if (params.family) {
        clauses.push(
            params.family === 'SINGLE'
                ? eq(accommodations.family, 'SINGLE')
                : ne(accommodations.family, 'SINGLE')
        );
    }
    if (params.createdAfter) {
        clauses.push(gte(accommodations.createdAt, params.createdAfter));
    }
    if (params.createdBefore) {
        clauses.push(lte(accommodations.createdAt, params.createdBefore));
    }
    if (params.destinationIds && params.destinationIds.length > 0) {
        clauses.push(inArray(accommodations.destinationId, params.destinationIds));
    } else if (params.destinationId) {
        clauses.push(eq(accommodations.destinationId, params.destinationId));
    }
    // HOS-3154: the listings of a destination's whole subtree (a department
    // lists its cities' accommodations). AND-ed with `destinationId(s)` when
    // both are sent, so the pair means their intersection.
    if (params.ancestorId) {
        clauses.push(
            buildDestinationSubtreeCondition({
                column: accommodations.destinationId,
                ancestorId: params.ancestorId
            })
        );
    }
    if (params.publishedOnly) {
        clauses.push(eq(accommodations.publicationStatus, 'PUBLISHED'));
    }
    // HOS-1898: `?isFeatured=` narrows on the single featuring source column.
    if (params.isFeatured !== undefined) {
        clauses.push(eq(accommodations.featuredByEntitlement, params.isFeatured));
    }
    if (params.minRating !== undefined) {
        clauses.push(gte(accommodations.averageRating, params.minRating));
    }
    if (params.maxRating !== undefined) {
        clauses.push(lte(accommodations.averageRating, params.maxRating));
    }
    // HOS-2017: only an explicit `false` filters. A listing "has reviews" when
    // `reviews_count > 0` (NOT NULL, default 0, kept in sync with the aggregates).
    if (params.includeNoReviews === false) {
        clauses.push(gt(accommodations.reviewsCount, 0));
    }
    if (params.allowsPets === true) {
        clauses.push(buildAllowsPetsClause());
    }
    if (params.features && params.features.length > 0) {
        // Intersection semantics: accommodation must have ALL provided feature IDs.
        clauses.push(buildFeatureIntersectionClause(params.features));
    }
    if (params.q) {
        clauses.push(
            or(
                safeIlike(accommodations.name, params.q),
                safeIlike(accommodations.description, params.q)
            ) as SQL<unknown>
        );
    }

    // SPEC-097 — viewport bbox on EXACT coordinates under location.coordinates
    // (JSONB). Needs all four edges.
    if (
        params.bboxNorth !== undefined &&
        params.bboxSouth !== undefined &&
        params.bboxEast !== undefined &&
        params.bboxWest !== undefined
    ) {
        clauses.push(
            sql`(${accommodations.location}->'coordinates'->>'lat')::numeric BETWEEN ${params.bboxSouth} AND ${params.bboxNorth}`
        );
        clauses.push(
            sql`(${accommodations.location}->'coordinates'->>'long')::numeric BETWEEN ${params.bboxWest} AND ${params.bboxEast}`
        );
    }

    // Geo radius — haversine km from the centre. Needs the full triplet;
    // partial input is ignored.
    if (
        params.latitude !== undefined &&
        params.longitude !== undefined &&
        params.radius !== undefined
    ) {
        clauses.push(buildGeoRadiusClause(params.latitude, params.longitude, params.radius));
    }

    // HOS-55 — one OR for all the unit filters together, never one per filter: a
    // complex whose cheap unit is small and whose large unit is expensive must not
    // match (AC-11.1). Skipped when nothing asks about units, so an owner still sees
    // a draft complex that has no published unit yet.
    const singleConditions = buildSingleListingConditions(params);
    if (params.publishedOnly || singleConditions.length > 0) {
        clauses.push(
            or(
                and(eq(accommodations.family, 'SINGLE'), ...singleConditions),
                buildUnitGroupMatchClause({ params })
            ) as SQL<unknown>
        );
    }

    return clauses;
}

/**
 * Convenience wrapper: the conditions of {@link buildAccommodationSearchConditions}
 * joined with `AND`.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.params - Search input, optionally with `publishedOnly`.
 * @returns The combined WHERE expression.
 */
export function buildAccommodationSearchWhere({
    params
}: {
    readonly params: AccommodationSearchFilterInput;
}): SQL<unknown> | undefined {
    return and(...buildAccommodationSearchConditions({ params }));
}

/** How a search param is honoured. See {@link ACCOMMODATION_SEARCH_FILTER_HANDLING}. */
export type AccommodationSearchFilterHandling =
    | {
          /** Narrows the rows inside {@link buildAccommodationSearchConditions}. */
          readonly kind: 'builder';
          /** A minimal input that must change the rendered SQL. */
          readonly sample: Partial<AccommodationSearchInput>;
      }
    | {
          /** Honoured outside the WHERE builder (ordering, projection, service). */
          readonly kind: 'elsewhere';
          readonly reason: string;
      }
    | {
          /**
           * Accepted by the schema but NOT implemented anywhere. Listing a key
           * here is the explicit, reviewable form of the bug this file exists to
           * prevent. The test pins that the builder really ignores it, so
           * implementing it forces the entry to move to `builder`.
           */
          readonly kind: 'known-gap';
          readonly sample: Partial<AccommodationSearchInput>;
          readonly reason: string;
      };

/**
 * Ledger of every `AccommodationSearchInput` key. A `Record` over the schema
 * keys: a new search param does not compile until it is classified here.
 */
export const ACCOMMODATION_SEARCH_FILTER_HANDLING: Readonly<
    Record<keyof AccommodationSearchInput, AccommodationSearchFilterHandling>
> = {
    page: { kind: 'elsewhere', reason: 'pagination (LIMIT/OFFSET in search)' },
    pageSize: { kind: 'elsewhere', reason: 'pagination (LIMIT/OFFSET in search)' },
    sortBy: { kind: 'elsewhere', reason: 'ORDER BY (buildAccommodationOrderBy)' },
    sortOrder: { kind: 'elsewhere', reason: 'ORDER BY (buildAccommodationOrderBy)' },
    sorts: { kind: 'elsewhere', reason: 'ORDER BY (buildAccommodationOrderBy)' },
    featuredFirst: { kind: 'elsewhere', reason: 'ORDER BY pin (buildAccommodationOrderBy)' },
    q: { kind: 'builder', sample: { q: 'casa' } },
    type: { kind: 'builder', sample: { type: AccommodationTypeEnum.HOTEL } },
    types: { kind: 'builder', sample: { types: [AccommodationTypeEnum.HOTEL] } },
    family: { kind: 'builder', sample: { family: 'MULTI' } },
    isFeatured: { kind: 'builder', sample: { isFeatured: true } },
    minPrice: { kind: 'builder', sample: { minPrice: 10 } },
    maxPrice: { kind: 'builder', sample: { maxPrice: 10 } },
    currency: { kind: 'builder', sample: { currency: PriceCurrencyEnum.ARS } },
    createdAfter: { kind: 'builder', sample: { createdAfter: new Date('2026-01-01') } },
    createdBefore: { kind: 'builder', sample: { createdBefore: new Date('2026-01-01') } },
    destinationId: {
        kind: 'builder',
        sample: { destinationId: '11111111-1111-4111-8111-111111111111' }
    },
    destinationIds: {
        kind: 'builder',
        sample: { destinationIds: ['11111111-1111-4111-8111-111111111111'] }
    },
    ancestorId: {
        kind: 'builder',
        sample: { ancestorId: '11111111-1111-4111-8111-111111111111' }
    },
    latitude: { kind: 'builder', sample: { latitude: -32.4, longitude: -58.2, radius: 5 } },
    longitude: { kind: 'builder', sample: { latitude: -32.4, longitude: -58.2, radius: 5 } },
    radius: { kind: 'builder', sample: { latitude: -32.4, longitude: -58.2, radius: 5 } },
    poiId: { kind: 'elsewhere', reason: 'resolved to latitude/longitude by the service' },
    poiSlug: { kind: 'elsewhere', reason: 'resolved to latitude/longitude by the service' },
    bboxNorth: {
        kind: 'builder',
        sample: { bboxNorth: 1, bboxSouth: 0, bboxEast: 1, bboxWest: 0 }
    },
    bboxSouth: {
        kind: 'builder',
        sample: { bboxNorth: 1, bboxSouth: 0, bboxEast: 1, bboxWest: 0 }
    },
    bboxEast: {
        kind: 'builder',
        sample: { bboxNorth: 1, bboxSouth: 0, bboxEast: 1, bboxWest: 0 }
    },
    bboxWest: {
        kind: 'builder',
        sample: { bboxNorth: 1, bboxSouth: 0, bboxEast: 1, bboxWest: 0 }
    },
    minGuests: { kind: 'builder', sample: { minGuests: 2 } },
    maxGuests: { kind: 'builder', sample: { maxGuests: 2 } },
    minBedrooms: { kind: 'builder', sample: { minBedrooms: 1 } },
    maxBedrooms: { kind: 'builder', sample: { maxBedrooms: 1 } },
    minBathrooms: { kind: 'builder', sample: { minBathrooms: 1 } },
    maxBathrooms: { kind: 'builder', sample: { maxBathrooms: 1 } },
    minRating: { kind: 'builder', sample: { minRating: 3 } },
    maxRating: { kind: 'builder', sample: { maxRating: 3 } },
    includeNoPrice: { kind: 'builder', sample: { includeNoPrice: false } },
    includeNoReviews: { kind: 'builder', sample: { includeNoReviews: false } },
    amenities: { kind: 'builder', sample: { amenities: ['11111111-1111-4111-8111-111111111111'] } },
    features: { kind: 'builder', sample: { features: ['11111111-1111-4111-8111-111111111111'] } },
    anyAmenityGroups: {
        kind: 'builder',
        sample: { anyAmenityGroups: [['11111111-1111-4111-8111-111111111111']] }
    },
    allowsPets: { kind: 'builder', sample: { allowsPets: true } },
    includeAmenities: { kind: 'elsewhere', reason: 'relation projection, not a row filter' },
    includeFeatures: { kind: 'elsewhere', reason: 'relation projection, not a row filter' },
    ownerId: { kind: 'builder', sample: { ownerId: '11111111-1111-4111-8111-111111111111' } },
    checkIn: {
        kind: 'builder',
        sample: { checkIn: new Date('2026-01-01'), checkOut: new Date('2026-01-03') }
    },
    checkOut: {
        kind: 'builder',
        sample: { checkIn: new Date('2026-01-01'), checkOut: new Date('2026-01-03') }
    }
};
