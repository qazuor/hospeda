/**
 * @file unit-group-summaries.ts
 * @description What a listing card says about the units of a complex or hotel
 * (HOS-55): how many it has, its first groups, and the places that the search adds up to.
 *
 * One statement for the whole page, never one per listing. It selects only what a
 * tourist may read: no unit ids, no internal unit names, no stored or draft units.
 */

import type { UnitSaleMode } from '@repo/schemas';
import { inArray, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationUnitGroups } from '../../schemas/accommodation/accommodation_unit_group.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import {
    buildFreeUnitCondition,
    buildMatchedPlacesExpression,
    type UnitGroupMatchParams
} from './unit-group-match-clause.ts';

/** How many groups a card shows. */
export const MAX_UNIT_GROUP_SUMMARIES = 3;

/** One group of identical units, as a card shows it. */
export interface UnitGroupSummary {
    readonly name: string;
    /** Pesos per night, per unit or per bed according to `saleMode`. */
    readonly price: number | null;
    readonly saleMode: UnitSaleMode;
}

/** The units of one complex or hotel, as a card shows them. */
export interface ListingUnitSummary {
    /** Operative units: published and in service, whatever the search asks. */
    readonly unitCount: number;
    /** The first groups with an operative unit, in the owner's order. */
    readonly unitGroupSummaries: readonly UnitGroupSummary[];
    /**
     * How the group that sets the "From" price is sold, `null` without prices. That group may be
     * out of `unitGroupSummaries`. At the same price a whole unit goes before a bed.
     */
    readonly fromPriceSaleMode: UnitSaleMode | null;
    /** Places of the units that pass the search. The same sum the filter compares. */
    readonly matchedPlaces: number;
}

/**
 * The public price of a unit group. The cards and the detail page share it, so both show the same.
 *
 * @param input.priceMinor - Centavos, as saved.
 * @returns The same amount in pesos, or `null` when the group has no price.
 */
export function toPublicUnitPrice({
    priceMinor
}: {
    readonly priceMinor: number | null;
}): number | null {
    return priceMinor === null ? null : priceMinor / 100;
}

/** The JSON object the summary subquery builds. */
interface UnitsJson {
    readonly unitCount: number;
    readonly fromPriceSaleMode: UnitSaleMode | null;
    readonly groups: readonly {
        readonly name: string;
        readonly priceMinor: number | null;
        readonly saleMode: UnitSaleMode;
    }[];
}

/**
 * Reads the unit summary of the complexes and hotels of one result page.
 *
 * @param input.accommodationIds - The complexes and hotels of the page. None
 *   answers an empty map without a query.
 * @param input.params - The params of the search that produced the page, so that
 *   `matchedPlaces` is the sum the filter used.
 * @param input.tx - Optional transaction client.
 * @returns The summary per accommodation id.
 * @throws DbError when the read fails. Do not hide it: without a summary a
 *   complex would look like a common listing.
 */
export async function findUnitSummariesForPage({
    accommodationIds,
    params,
    tx
}: {
    readonly accommodationIds: readonly string[];
    readonly params: UnitGroupMatchParams;
    readonly tx?: DrizzleClient;
}): Promise<ReadonlyMap<string, ListingUnitSummary>> {
    if (accommodationIds.length === 0) return new Map();
    // The outer correlation is raw for the reason given in `unit-group-match-clause.ts`.
    const units = sql<UnitsJson>`(
        SELECT jsonb_build_object(
            'unitCount', COALESCE(SUM(o.units), 0),
            'fromPriceSaleMode', (
                ARRAY_AGG(o.sale_mode ORDER BY o.price_minor, (o.sale_mode = 'BED'))
                    FILTER (WHERE o.price_minor IS NOT NULL)
            )[1],
            'groups', COALESCE(
                jsonb_agg(
                    jsonb_build_object('name', o.name, 'priceMinor', o.price_minor, 'saleMode', o.sale_mode)
                    ORDER BY o.position
                ) FILTER (WHERE o.position <= ${MAX_UNIT_GROUP_SUMMARIES}),
                '[]'::jsonb
            )
        )
        FROM (
            SELECT g.name, g.price_minor, g.sale_mode, operative.units,
                ROW_NUMBER() OVER (ORDER BY g.sort_order, g.id) AS position
            FROM ${accommodationUnitGroups} g
            CROSS JOIN LATERAL (
                SELECT COUNT(*) AS units
                FROM ${accommodationUnits} u
                WHERE u.unit_group_id = g.id AND ${buildFreeUnitCondition({ params: {} })}
            ) operative
            WHERE g.accommodation_id = "accommodations"."id"
              AND g.deleted_at IS NULL
              AND operative.units > 0
        ) o
    )`;
    try {
        const rows = await (tx ?? getDb())
            .select({
                id: accommodations.id,
                units,
                matchedPlaces: buildMatchedPlacesExpression({ params })
            })
            .from(accommodations)
            .where(inArray(accommodations.id, [...accommodationIds]));
        return new Map(
            rows.map((row) => [
                row.id,
                {
                    unitCount: row.units.unitCount,
                    unitGroupSummaries: row.units.groups.map(({ name, priceMinor, saleMode }) => ({
                        name,
                        price: toPublicUnitPrice({ priceMinor }),
                        saleMode
                    })),
                    fromPriceSaleMode: row.units.fromPriceSaleMode,
                    matchedPlaces: row.matchedPlaces
                }
            ])
        );
    } catch (error) {
        throw new DbError(
            'accommodationUnitGroups',
            'findUnitSummariesForPage',
            { count: accommodationIds.length },
            error instanceof Error ? error.message : String(error)
        );
    }
}
