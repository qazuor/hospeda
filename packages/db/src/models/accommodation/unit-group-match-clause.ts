/**
 * @file unit-group-match-clause.ts
 * @description The search condition of a complex or hotel (HOS-55): the listing
 * matches when the units that pass the filters add up to enough places.
 *
 * Every filter judges ONE unit group inside a single subquery. Checking each
 * filter on its own would match a listing whose cheap unit is small and whose
 * large unit is expensive (AC-11.1).
 *
 * The subqueries name every column by raw identifiers, because Drizzle's
 * relational API re-aliases typed column refs to the outer table (see
 * `buildAmenityIntersectionClause`). The outer correlation is raw too: in the
 * SELECT list of a single-table query a typed `accommodations.id` renders as a
 * bare `"id"`, which would silently mean `g.id`.
 *
 * Cost: one sum per candidate listing that is NOT common, always entered by the
 * listing's id. A common listing never runs it: `family` is checked first.
 */

import type { AccommodationSearchInput } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationUnitGroups } from '../../schemas/accommodation/accommodation_unit_group.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import { rAccommodationAmenity } from '../../schemas/accommodation/r_accommodation_amenity.dbschema.ts';
import { rAccommodationUnitGroupAmenity } from '../../schemas/accommodation/r_accommodation_unit_group_amenity.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { toUtcDay } from './accommodation-search-filter-clauses.ts';

/** The search params that describe a unit instead of the whole establishment. */
export type UnitGroupMatchParams = Pick<
    AccommodationSearchInput,
    | 'minPrice'
    | 'maxPrice'
    | 'currency'
    | 'minGuests'
    | 'maxGuests'
    | 'minBedrooms'
    | 'maxBedrooms'
    | 'minBathrooms'
    | 'maxBathrooms'
    | 'amenities'
    | 'anyAmenityGroups'
    | 'checkIn'
    | 'checkOut'
>;

/**
 * Integer bounds every group must respect. `minGuests` is absent on purpose: it
 * is compared with the sum of the units, not with each one.
 */
const GROUP_BOUNDS = [
    ['maxGuests', 'capacity', '<='],
    ['minBedrooms', 'bedrooms', '>='],
    ['maxBedrooms', 'bedrooms', '<='],
    ['minBathrooms', 'bathrooms', '>='],
    ['maxBathrooms', 'bathrooms', '<=']
] as const;

/** The place shares one of the amenities, or the group has one of its own. */
function buildGroupAmenityCondition(amenityIds: readonly string[]): SQL<unknown> {
    const idList = sql.join(
        amenityIds.map((id) => sql`${id}`),
        sql`, `
    );
    return sql<unknown>`(EXISTS (
        SELECT 1 FROM ${rAccommodationAmenity} a
        WHERE a.accommodation_id = g.accommodation_id AND a.amenity_id IN (${idList})
    ) OR EXISTS (
        SELECT 1 FROM ${rAccommodationUnitGroupAmenity} ga
        WHERE ga.unit_group_id = g.id AND ga.amenity_id IN (${idList})
    ))`;
}

/**
 * Condition of a unit that adds places: live, published, in service and, when
 * both dates are given, free during the whole half-open stay `[checkIn, checkOut)`.
 * It is the SAME unit every night: nights split between two units do not count.
 *
 * The caller's query must alias `accommodation_unit` as `u`.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.params - The search dates; a lone date is ignored.
 * @returns The SQL condition over `u`.
 */
export function buildFreeUnitCondition({
    params
}: {
    readonly params: Pick<UnitGroupMatchParams, 'checkIn' | 'checkOut'>;
}): SQL<unknown> {
    const operational = sql<unknown>`u.deleted_at IS NULL AND u.status = 'PUBLISHED' AND u.out_of_service = false`;
    if (!params.checkIn || !params.checkOut) return operational;
    return sql<unknown>`${operational} AND NOT EXISTS (
        SELECT 1 FROM ${accommodationOccupancy} ao
        WHERE ao.accommodation_id = u.accommodation_id
          AND ao.unit_id = u.id
          AND ao.date >= ${toUtcDay(params.checkIn)}
          AND ao.date < ${toUtcDay(params.checkOut)}
          AND ao.is_blocked = true
    )`;
}

/**
 * Condition of a group whose units may add places: live, and passing every
 * requested filter by itself.
 *
 * The caller's query must alias `accommodation_unit_group` as `g`.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.params - The search params; prices in pesos, as in the search input.
 * @returns The SQL condition over `g`.
 */
export function buildMatchingGroupCondition({
    params
}: {
    readonly params: UnitGroupMatchParams;
}): SQL<unknown> {
    const conditions: SQL<unknown>[] = [sql`g.deleted_at IS NULL`];
    // The filter comes in pesos and `price_minor` is in centavos.
    if (params.minPrice !== undefined) {
        conditions.push(sql`g.price_minor >= ${params.minPrice}::numeric * 100`);
    }
    if (params.maxPrice !== undefined) {
        conditions.push(sql`g.price_minor <= ${params.maxPrice}::numeric * 100`);
    }
    if (params.currency) {
        conditions.push(sql`g.currency = ${params.currency}`);
    }
    for (const [param, column, operator] of GROUP_BOUNDS) {
        const value = params[param];
        if (value !== undefined) {
            conditions.push(sql`g.${sql.raw(column)} ${sql.raw(operator)} ${value}`);
        }
    }
    for (const amenityId of params.amenities ?? []) {
        conditions.push(buildGroupAmenityCondition([amenityId]));
    }
    for (const group of params.anyAmenityGroups ?? []) {
        // An empty list is an active toggle without catalog rows: match nothing.
        conditions.push(group.length === 0 ? sql`FALSE` : buildGroupAmenityCondition(group));
    }
    return sql.join(conditions, sql` AND `);
}

/**
 * The places that the matching units of a listing add up to: the sum of
 * `capacity` over every free unit of every group that passes the filters. Zero
 * for a common listing, which has no groups.
 *
 * Correlated with `"accommodations"."id"`, so the outer query must select from
 * `accommodations` without another alias.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.params - The search params.
 * @returns A scalar SQL expression.
 */
export function buildMatchedPlacesExpression({
    params
}: {
    readonly params: UnitGroupMatchParams;
}): SQL<number> {
    return sql<number>`(
        SELECT COALESCE(SUM(g.capacity * free.units), 0)::int
        FROM ${accommodationUnitGroups} g
        CROSS JOIN LATERAL (
            SELECT COUNT(*) AS units
            FROM ${accommodationUnits} u
            WHERE u.unit_group_id = g.id AND ${buildFreeUnitCondition({ params })}
        ) free
        WHERE g.accommodation_id = "accommodations"."id"
          AND ${buildMatchingGroupCondition({ params })}
    )`;
}

/**
 * WHERE clause of the complexes and hotels: their matching units together hold
 * the requested people. Without `minGuests`, one matching unit is enough.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.params - The search params.
 * @returns The SQL condition; always false for a common listing.
 */
export function buildUnitGroupMatchClause({
    params
}: {
    readonly params: UnitGroupMatchParams;
}): SQL<unknown> {
    return sql<unknown>`(${accommodations.family} <> 'SINGLE' AND ${buildMatchedPlacesExpression({ params })} >= ${params.minGuests ?? 1})`;
}

/**
 * Counts, per unit group of one listing, the units free during the whole stay
 * `[checkIn, checkOut)`, by the same condition the search uses.
 *
 * Every group with an operative unit is listed, with `freeCount: 0` when it is
 * full; a group without operative units is not named. Ordered as the owner set
 * the groups.
 *
 * @param input - Object wrapper (RO-RO).
 * @param input.accommodationId - The complex or hotel.
 * @param input.checkIn - First night of the stay.
 * @param input.checkOut - Departure day; its night does not count.
 * @param input.tx - Optional transaction client.
 * @returns One entry per group, counting whole units (dorms, not beds).
 * @throws DbError when the read fails. Never read a failure as "no units".
 */
export async function countFreeUnitsByGroup({
    accommodationId,
    checkIn,
    checkOut,
    tx
}: {
    readonly accommodationId: string;
    readonly checkIn: Date;
    readonly checkOut: Date;
    readonly tx?: DrizzleClient;
}): Promise<{ id: string; freeCount: number }[]> {
    try {
        const { rows } = await (tx ?? getDb()).execute<{ id: string; freeCount: number }>(sql`
            SELECT g.id AS "id",
                COUNT(*) FILTER (
                    WHERE ${buildFreeUnitCondition({ params: { checkIn, checkOut } })}
                )::int AS "freeCount"
            FROM ${accommodationUnitGroups} g
            JOIN ${accommodationUnits} u
              ON u.unit_group_id = g.id AND ${buildFreeUnitCondition({ params: {} })}
            WHERE g.accommodation_id = ${accommodationId} AND g.deleted_at IS NULL
            GROUP BY g.id
            ORDER BY g.sort_order, g.id
        `);
        return rows.map(({ id, freeCount }) => ({ id, freeCount }));
    } catch (error) {
        throw new DbError(
            'accommodationUnitGroups',
            'countFreeUnitsByGroup',
            { accommodationId },
            error instanceof Error ? error.message : String(error)
        );
    }
}
