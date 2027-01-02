/**
 * @file accommodation-unit-stats.query.ts
 * @description The figures of the unit groups of one complex or hotel (HOS-55): one statement per
 * source, never one per group or per unit.
 *
 * Each statement answers the rows AND the total, because a total is not the sum of the rows: an
 * inquiry for two groups is one inquiry, and a deleted group has no row but still counts
 * (AC-13.4, AC-13.6).
 */

import { ConversationStatusEnum, EntityInteractionKindEnum, EntityTypeEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationUnitGroups } from '../../schemas/accommodation/accommodation_unit_group.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import { conversations } from '../../schemas/conversation/conversations.dbschema.ts';
import { entityInteractions } from '../../schemas/entity-interaction/entity_interaction.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { marketTimezoneSql } from '../../utils/drizzle-helpers.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError } from '../../utils/logger.ts';

const ENTITY_NAME = 'accommodationUnitStats';

/** A listing, from an instant on. */
export interface UnitStatsSinceInput {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    /** Inclusive: the local midnight the window starts at, from `getLocalDayWindow`. */
    readonly windowStart: Date;
}

/** How many visitors a group drew. */
export interface UnitGroupInteractionCounts {
    readonly opened: number;
    readonly whatsappClicks: number;
}

/** Interactions of a listing, by group. */
export interface UnitInteractionStats {
    /** By group id, deleted ones included. A group nobody touched is absent. */
    readonly byGroup: ReadonlyMap<string, UnitGroupInteractionCounts>;
    /** Every WhatsApp click of the listing, whether or not it came from a group. */
    readonly whatsappClicks: number;
}

/** Inquiries of a listing, by group. */
export interface UnitInquiryStats {
    /** By group id, deleted ones included. A group nobody asked about is absent. */
    readonly byGroup: ReadonlyMap<string, number>;
    /** Inquiries that name no group. */
    readonly general: number;
    /** Every inquiry, once: the general ones and the ones that name any group. */
    readonly total: number;
}

/** The nights of one group within a window, its units added up. */
export interface UnitGroupNights {
    readonly groupId: string;
    readonly name: string;
    /** Its nights still count in the total of the listing. */
    readonly isDeleted: boolean;
    readonly occupiedNights: number;
    /** Nights in which its units existed, counted from their first publication. */
    readonly possibleNights: number;
}

/** Runs a statement, and wraps its failure as the models do. */
async function readRows<T>({
    method,
    accommodationId,
    execute
}: {
    readonly method: string;
    readonly accommodationId: string;
    readonly execute: () => Promise<{ readonly rows: T[] }>;
}): Promise<T[]> {
    try {
        return (await execute()).rows;
    } catch (error) {
        const err = toSafeDbError(error);
        logError(ENTITY_NAME, method, { accommodationId }, err);
        throw new DbError(ENTITY_NAME, method, { accommodationId }, err.message);
    }
}

/**
 * Counts how many times each group was opened, and the WhatsApp clicks.
 *
 * An opening is one per visitor, group and Argentina day, the rule it is recorded with. A click is
 * one per visitor and 30 minutes, the rule of `EntityInteractionModel.getEngagementClickRows`, so
 * the total is the one the rest of the panel shows.
 *
 * @param input - {@link UnitStatsSinceInput}
 * @returns The counts by group and the clicks of the whole listing
 * @throws {DbError} If the query fails
 */
export async function findUnitInteractionStats({
    tx,
    accommodationId,
    windowStart
}: UnitStatsSinceInput): Promise<UnitInteractionStats> {
    const { UNIT_GROUP_VIEW, WHATSAPP_CLICK } = EntityInteractionKindEnum;
    const rows = await readRows({
        method: 'findUnitInteractionStats',
        accommodationId,
        execute: () =>
            tx.execute<{
                groupId: string | null;
                isTotal: boolean;
                opened: number;
                whatsappClicks: number;
            }>(sql`
            SELECT
                unit_group_id AS "groupId",
                GROUPING(unit_group_id) = 1 AS "isTotal",
                COUNT(DISTINCT (
                    visitor_hash,
                    DATE_TRUNC('day', occurred_at AT TIME ZONE ${marketTimezoneSql()})
                )) FILTER (WHERE kind = ${UNIT_GROUP_VIEW}::entity_interaction_kind_enum)::int
                    AS opened,
                COUNT(DISTINCT (
                    visitor_hash,
                    FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                )) FILTER (WHERE kind = ${WHATSAPP_CLICK}::entity_interaction_kind_enum)::int
                    AS "whatsappClicks"
            FROM ${entityInteractions}
            WHERE entity_type = ${EntityTypeEnum.ACCOMMODATION}::entity_type_enum
              AND entity_id = ${accommodationId}::uuid
              AND kind IN (
                  ${UNIT_GROUP_VIEW}::entity_interaction_kind_enum,
                  ${WHATSAPP_CLICK}::entity_interaction_kind_enum
              )
              AND occurred_at >= ${windowStart}
            GROUP BY GROUPING SETS ((unit_group_id), ())
        `)
    });
    const byGroup = new Map<string, UnitGroupInteractionCounts>();
    let total = 0;
    for (const { groupId, isTotal, opened, whatsappClicks } of rows) {
        if (isTotal) total = whatsappClicks;
        else if (groupId !== null) byGroup.set(groupId, { opened, whatsappClicks });
    }
    return { byGroup, whatsappClicks: total };
}

/**
 * Counts the inquiries by group. What is an inquiry is the rule of the other panels
 * (`countCreatedSinceQuery`): neither deleted nor waiting for the guest to verify their email.
 *
 * @param input - {@link UnitStatsSinceInput}
 * @returns The inquiries by group, the general ones and all of them
 * @throws {DbError} If the query fails
 */
export async function findUnitInquiryStats({
    tx,
    accommodationId,
    windowStart
}: UnitStatsSinceInput): Promise<UnitInquiryStats> {
    const rows = await readRows({
        method: 'findUnitInquiryStats',
        accommodationId,
        // The CASE keeps `jsonb_array_elements` from failing on anything that is not a list.
        execute: () =>
            tx.execute<{ groupId: string | null; isTotal: boolean; inquiries: number }>(sql`
            SELECT
                requested.group_id AS "groupId",
                GROUPING(requested.group_id) = 1 AS "isTotal",
                COUNT(DISTINCT c.id)::int AS inquiries
            FROM ${conversations} c
            LEFT JOIN LATERAL (
                SELECT line ->> 'unitGroupId' AS group_id
                FROM jsonb_array_elements(
                    CASE WHEN jsonb_typeof(c.requested_units) = 'array'
                        THEN c.requested_units
                        ELSE '[]'::jsonb
                    END
                ) AS line
            ) requested ON true
            WHERE c.accommodation_id = ${accommodationId}::uuid
              AND c.deleted_at IS NULL
              AND c.status <> ${ConversationStatusEnum.PENDING_VERIFICATION}
              AND c.created_at >= ${windowStart}
            GROUP BY GROUPING SETS ((requested.group_id), ())
        `)
    });
    const byGroup = new Map<string, number>();
    let general = 0;
    let total = 0;
    for (const { groupId, isTotal, inquiries } of rows) {
        if (isTotal) total = inquiries;
        else if (groupId === null) general = inquiries;
        else byGroup.set(groupId, inquiries);
    }
    return { byGroup, general, total };
}

/**
 * Adds up the nights of every group of a listing, in the owner's order, deleted ones included.
 *
 * The possible nights of a unit go from its first publication, or from the start of the window if
 * it is later, until its deletion: that day is out, because deleting a unit also frees its nights
 * from that day on. A unit never published has none. Hidden, stored and out of service units keep
 * theirs: the owner's calendar still shows them and takes bookings for them.
 *
 * An occupied night counts once per unit whatever its sources, and only if it is a possible one,
 * so a group is never over 100%.
 *
 * @param input.accommodationId - The complex or hotel
 * @param input.from - First night, `YYYY-MM-DD`
 * @param input.to - Last night, INCLUSIVE, `YYYY-MM-DD`
 * @returns One row per group, with zeros when it has no nights
 * @throws {DbError} If the query fails
 */
export async function findUnitGroupNights({
    tx,
    accommodationId,
    from,
    to
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    readonly from: string;
    readonly to: string;
}): Promise<UnitGroupNights[]> {
    return readRows({
        method: 'findUnitGroupNights',
        accommodationId,
        // LEAST ignores a NULL: a live unit ends with the window.
        execute: () =>
            tx.execute<UnitGroupNights & Record<string, unknown>>(sql`
            WITH unit_nights AS (
                SELECT
                    u.id,
                    u.unit_group_id,
                    GREATEST(
                        ${from}::date,
                        (u.first_published_at AT TIME ZONE ${marketTimezoneSql()})::date
                    ) AS first_night,
                    LEAST(
                        ${to}::date + 1,
                        (u.deleted_at AT TIME ZONE ${marketTimezoneSql()})::date
                    ) AS end_date
                FROM ${accommodationUnits} u
                WHERE u.accommodation_id = ${accommodationId}::uuid
                  AND u.first_published_at IS NOT NULL
            ),
            possible AS (
                SELECT unit_group_id, SUM(GREATEST(end_date - first_night, 0))::int AS nights
                FROM unit_nights
                GROUP BY unit_group_id
            ),
            occupied AS (
                SELECT n.unit_group_id, COUNT(DISTINCT (o.unit_id, o.date))::int AS nights
                FROM unit_nights n
                JOIN ${accommodationOccupancy} o
                  ON o.accommodation_id = ${accommodationId}::uuid
                 AND o.unit_id = n.id
                 AND o.is_blocked
                 AND o.date >= n.first_night
                 AND o.date < n.end_date
                GROUP BY n.unit_group_id
            )
            SELECT
                g.id AS "groupId",
                g.name,
                g.deleted_at IS NOT NULL AS "isDeleted",
                COALESCE(occupied.nights, 0) AS "occupiedNights",
                COALESCE(possible.nights, 0) AS "possibleNights"
            FROM ${accommodationUnitGroups} g
            LEFT JOIN possible ON possible.unit_group_id = g.id
            LEFT JOIN occupied ON occupied.unit_group_id = g.id
            WHERE g.accommodation_id = ${accommodationId}::uuid
            ORDER BY g.sort_order, g.id
        `)
    });
}
