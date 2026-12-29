/**
 * @file public-unit-groups.ts
 * @description The unit groups of one complex or hotel as its public page shows them (HOS-55).
 *
 * One statement, with an explicit list of columns: only what a tourist may read. The photos are
 * not here, because their cap depends on the owner's plan.
 */

import type { PublicUnitGroup } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationUnitGroups } from '../../schemas/accommodation/accommodation_unit_group.dbschema.ts';
import { amenities } from '../../schemas/accommodation/amenity.dbschema.ts';
import { rAccommodationUnitGroupAmenity } from '../../schemas/accommodation/r_accommodation_unit_group_amenity.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { buildFreeUnitCondition } from './unit-group-match-clause.ts';
import { toPublicUnitPrice } from './unit-group-summaries.ts';

/** A public unit group without its photos. */
export type PublicUnitGroupRow = Omit<PublicUnitGroup, 'photos'>;

/**
 * Reads the live groups of a listing that have an operative unit, in the owner's order. Operative
 * is the condition of the search and of the listing cards.
 *
 * @param input.accommodationId - The complex or hotel.
 * @param input.forDraftPreview - Only for the preview of a listing in DRAFT: its units are drafts
 *   until it is published, so it reads the complete groups with a draft or published unit in
 *   service. "Complete" is the rule of the price the preview shows (`computeUnitDerivedFields`).
 * @param input.tx - Optional transaction client.
 * @returns The groups, each with its count of operative units and its own amenities.
 * @throws DbError when the read fails. Never read a failure as "no units".
 */
export async function findPublicUnitGroups({
    accommodationId,
    forDraftPreview = false,
    tx
}: {
    readonly accommodationId: string;
    readonly forDraftPreview?: boolean;
    readonly tx?: DrizzleClient;
}): Promise<PublicUnitGroupRow[]> {
    const countedUnit = forDraftPreview
        ? sql`u.deleted_at IS NULL AND u.status IN ('DRAFT', 'PUBLISHED') AND u.out_of_service = false`
        : buildFreeUnitCondition({ params: {} });
    const completeGroup = forDraftPreview
        ? sql`AND btrim(g.name) <> '' AND g.price_minor IS NOT NULL AND g.capacity IS NOT NULL
              AND g.bedrooms IS NOT NULL AND g.bathrooms IS NOT NULL`
        : sql``;
    try {
        const { rows } = await (tx ?? getDb()).execute<
            Omit<PublicUnitGroupRow, 'price'> & { readonly priceMinor: number | null }
        >(sql`
            SELECT g.id AS "id",
                g.name AS "name",
                g.name_i18n AS "nameI18n",
                g.description AS "description",
                g.description_i18n AS "descriptionI18n",
                g.sale_mode AS "saleMode",
                g.price_minor AS "priceMinor",
                g.currency AS "currency",
                g.capacity AS "capacity",
                g.bedrooms AS "bedrooms",
                g.bathrooms AS "bathrooms",
                g.bathroom_kind AS "bathroomKind",
                g.beds AS "beds",
                g.area_m2 AS "areaM2",
                operative.units AS "operativeCount",
                COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object('amenityId', a.id, 'slug', a.slug, 'icon', a.icon)
                        ORDER BY a.slug
                    )
                    FROM ${rAccommodationUnitGroupAmenity} ga
                    JOIN ${amenities} a ON a.id = ga.amenity_id
                    WHERE ga.unit_group_id = g.id
                ), '[]'::jsonb) AS "amenities"
            FROM ${accommodationUnitGroups} g
            CROSS JOIN LATERAL (
                SELECT COUNT(*)::int AS units
                FROM ${accommodationUnits} u
                WHERE u.unit_group_id = g.id AND ${countedUnit}
            ) operative
            WHERE g.accommodation_id = ${accommodationId}
              AND g.deleted_at IS NULL
              AND operative.units > 0
              ${completeGroup}
            ORDER BY g.sort_order, g.id
        `);
        return rows.map(({ priceMinor, ...group }) => ({
            ...group,
            price: toPublicUnitPrice({ priceMinor })
        }));
    } catch (error) {
        throw new DbError(
            'accommodationUnitGroups',
            'findPublicUnitGroups',
            { accommodationId },
            error instanceof Error ? error.message : String(error)
        );
    }
}
