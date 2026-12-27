/**
 * @file accommodation-search-filter-clauses.ts
 * @description The SQL clause builders behind the accommodation listing's WHERE
 * (price, amenity/feature sets, pets policy, geo radius, occupancy). Split out of
 * `accommodation-search-filters.ts` (500-line limit); that file still decides
 * WHICH clauses apply, through `buildAccommodationSearchConditions`, and keeps
 * the filter ledger. Pure builders: no query is run here.
 */

import { LISTING_PETS_ALLOWED_ADMISSIONS } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import { rAccommodationAmenity } from '../../schemas/accommodation/r_accommodation_amenity.dbschema.ts';
import { rAccommodationFeature } from '../../schemas/accommodation/r_accommodation_feature.dbschema.ts';
import { buildJsonbCoordinateExprs, buildWithinRadiusClause } from '../../utils/geo.ts';

/**
 * Build WHERE-clause conditions for `minPrice` / `maxPrice` filters. Operates
 * on the JSONB-extracted base price (`(price->>'price')::numeric`) instead of
 * comparing the whole JSONB object to a number (which Postgres allows but
 * yields lexicographic comparisons, not numeric — i.e. silently wrong).
 *
 * Returns an empty array when neither bound is set so callers can spread the
 * result into a `whereClauses` array unconditionally.
 */
export function buildBasePriceConditions(
    min: number | undefined,
    max: number | undefined
): SQL<unknown>[] {
    const out: SQL<unknown>[] = [];
    if (min !== undefined) {
        out.push(sql`(${accommodations.price}->>'price')::numeric >= ${min}`);
    }
    if (max !== undefined) {
        out.push(sql`(${accommodations.price}->>'price')::numeric <= ${max}`);
    }
    return out;
}

/**
 * Build a WHERE clause that restricts accommodations to those that have ALL
 * of the provided amenity IDs (set intersection — AND semantics).
 *
 * Implementation note (`sql.raw` for column refs): when this clause is
 * composed into `searchWithRelations` (Drizzle's relational query API with
 * lateral joins), template-literal column refs like
 * `${rAccommodationAmenity.accommodationId}` get re-aliased to the OUTER
 * table (`accommodations`) and the subquery fails at runtime — the resulting
 * SQL reads `WHERE "accommodations"."amenity_id" = ...`, which is nonsense.
 *
 * Workaround: emit the column names as raw identifiers so Drizzle doesn't
 * try to alias them. The table reference (`${rAccommodationAmenity}`) is
 * kept as a template arg because Drizzle correctly resolves it to the
 * table name string in the FROM clause.
 */
export function buildAmenityIntersectionClause(amenityIds: readonly string[]): SQL<unknown> {
    const n = amenityIds.length;
    const idList = sql.join(
        amenityIds.map((id) => sql`${id}`),
        sql`, `
    );
    return sql<unknown>`${accommodations.id} IN (
        SELECT "r_accommodation_amenity"."accommodation_id"
        FROM ${rAccommodationAmenity}
        WHERE "r_accommodation_amenity"."amenity_id" IN (${idList})
        GROUP BY "r_accommodation_amenity"."accommodation_id"
        HAVING COUNT(DISTINCT "r_accommodation_amenity"."amenity_id") = ${n}
    )`;
}

/**
 * Build a WHERE clause that restricts accommodations to those that have AT
 * LEAST ONE of the provided amenity IDs (OR semantics within the set).
 *
 * Used to back the public boolean shortcuts (`hasWifi`, `hasPool`,
 * `hasParking`, `allowsPets`) where the toggle should match against multiple
 * slug variants (e.g. `pool` + `heated_pool`). Different from
 * {@link buildAmenityIntersectionClause} which requires ALL ids.
 *
 * Same raw-identifier workaround as the intersection clause — see that
 * function's docstring for the Drizzle-aliasing background.
 */
export function buildAnyAmenityClause(amenityIds: readonly string[]): SQL<unknown> {
    const idList = sql.join(
        amenityIds.map((id) => sql`${id}`),
        sql`, `
    );
    return sql<unknown>`${accommodations.id} IN (
        SELECT "r_accommodation_amenity"."accommodation_id"
        FROM ${rAccommodationAmenity}
        WHERE "r_accommodation_amenity"."amenity_id" IN (${idList})
    )`;
}

/**
 * Build the `allowsPets` clause (HOS-2060): the listing's
 * `policies.pets.admission` is one of `LISTING_PETS_ALLOWED_ADMISSIONS`
 * (`yes`, `on_request`). The policy is the only source: the `pet_friendly`
 * amenity was folded into it by migration 0194 and retired.
 *
 * No index: the spec allows one only once a measured query needs it.
 */
export function buildAllowsPetsClause(): SQL<unknown> {
    const admissions = sql.join(
        LISTING_PETS_ALLOWED_ADMISSIONS.map((admission) => sql`${admission}`),
        sql`, `
    );
    return sql<unknown>`(${accommodations.policies}->'pets'->>'admission') IN (${admissions})`;
}

/**
 * Build a WHERE clause that restricts accommodations to those that have ALL
 * of the provided feature IDs (set intersection).
 *
 * Uses the same GROUP BY / HAVING COUNT(DISTINCT ...) = N pattern as
 * {@link buildAmenityIntersectionClause}.
 */
export function buildFeatureIntersectionClause(featureIds: readonly string[]): SQL<unknown> {
    const n = featureIds.length;
    const idList = sql.join(
        featureIds.map((id) => sql`${id}`),
        sql`, `
    );
    return sql<unknown>`${accommodations.id} IN (
        SELECT "r_accommodation_feature"."accommodation_id"
        FROM ${rAccommodationFeature}
        WHERE "r_accommodation_feature"."feature_id" IN (${idList})
        GROUP BY "r_accommodation_feature"."accommodation_id"
        HAVING COUNT(DISTINCT "r_accommodation_feature"."feature_id") = ${n}
    )`;
}

/**
 * Builds a WHERE clause that keeps accommodations whose stored coordinates are
 * within `radiusKm` of the supplied center using the haversine formula. The
 * coordinates live under `location.coordinates.{lat,long}` (JSONB, stored as
 * strings) and are cast to numeric on the fly. Delegates to the shared
 * `@repo/db` geo helpers (HOS-111 T-010 — see `utils/geo.ts`) so this formula
 * is defined exactly once across accommodation and destination geo queries.
 */
export function buildGeoRadiusClause(
    centerLat: number,
    centerLong: number,
    radiusKm: number
): SQL<unknown> {
    const { latExpr, longExpr } = buildJsonbCoordinateExprs(accommodations.location);
    return buildWithinRadiusClause({
        latCol: latExpr,
        longCol: longExpr,
        lat: centerLat,
        long: centerLong,
        radiusKm
    });
}

/**
 * The canonical UTC `YYYY-MM-DD` day of a search date, safe to bind against a
 * Postgres `date` column (see {@link buildOccupancyAvailabilityClause}).
 */
export function toUtcDay(date: Date): string {
    return date.toISOString().slice(0, 10);
}

/**
 * Build the correlated `NOT EXISTS` clause used to exclude accommodations
 * with a blocked day anywhere inside `[checkIn, checkOut)` (HOS-43 Phase 1).
 * Only called once the caller has verified BOTH dates are present — see the
 * `params.checkIn && params.checkOut` guard at each call site.
 *
 * Common (`SINGLE`) listings only: it reads any blocked day of the listing. A
 * complex or hotel is judged unit by unit in `unit-group-match-clause.ts`.
 *
 * Half-open range: `date >= checkIn AND date < checkOut`. The checkout day
 * itself is deliberately excluded — hotel semantics treat checkout as
 * "vacating", so an accommodation occupied 10→12 is free again for a search
 * of checkIn=12 / checkOut=13.
 *
 * `checkIn`/`checkOut` arrive as `Date` objects (the HTTP layer coerces the
 * `YYYY-MM-DD` query param via `z.coerce.date()`). They are normalized to
 * canonical UTC `YYYY-MM-DD` strings before binding as SQL parameters — `pg`'s
 * default `Date` serialization uses the process's LOCAL timezone getters,
 * which can silently shift the bound day by ±1 depending on the server's `TZ`
 * (a UTC-midnight `Date` serialized from a process running in `UTC-3`
 * resolves to the previous local day). Binding a canonical date string
 * sidesteps that landmine entirely; the target column is a native Postgres
 * `date`, so the implicit text→date cast on either bound is exact.
 *
 * Follows the same `FROM ${table} alias` + raw `alias.column` convention as
 * the correlated subqueries in {@link AccommodationModel.getMarketComparisonByOwnerId}
 * rather than the `${column}`-template-ref workaround documented on
 * {@link buildAmenityIntersectionClause} — there is no lateral-join
 * re-aliasing risk here because the subquery's own columns are never
 * expressed as typed Drizzle column refs, only the outer correlation
 * (`${accommodations.id}`) and the two bound date params are.
 */
export function buildOccupancyAvailabilityClause(checkIn: Date, checkOut: Date): SQL<unknown> {
    const checkInDate = toUtcDay(checkIn);
    const checkOutDate = toUtcDay(checkOut);
    return sql<unknown>`NOT EXISTS (
        SELECT 1 FROM ${accommodationOccupancy} ao
        WHERE ao.accommodation_id = ${accommodations.id}
          AND ao.date >= ${checkInDate}
          AND ao.date < ${checkOutDate}
          AND ao.is_blocked = true
    )`;
}
