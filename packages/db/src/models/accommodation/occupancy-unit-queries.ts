/**
 * Occupancy of a multi-unit listing as a whole (HOS-4090).
 */
import { and, asc, count, countDistinct, eq, gte, isNull, lt } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * Days on which EVERY operative unit of a listing is occupied.
 *
 * Operative means published, not out of service and not deleted: a unit nobody can book does
 * not keep the place open. A unit with rows from two sources on one night counts once.
 *
 * @param input.accommodationId - The multi-unit listing.
 * @param input.from - Inclusive lower bound, `YYYY-MM-DD`. Omit it for no lower bound.
 * @param input.to - Exclusive upper bound, `YYYY-MM-DD`. Omit it for no upper bound.
 * @param tx - Optional transaction client.
 * @returns The dates, ascending. Empty when the listing has no operative unit.
 */
export async function findFullyOccupiedDates(
    {
        accommodationId,
        from,
        to
    }: {
        readonly accommodationId: string;
        readonly from?: string;
        readonly to?: string;
    },
    tx?: DrizzleClient
): Promise<string[]> {
    const db = tx ?? getDb();
    const isOperative = and(
        eq(accommodationUnits.accommodationId, accommodationId),
        eq(accommodationUnits.status, 'PUBLISHED'),
        eq(accommodationUnits.outOfService, false),
        isNull(accommodationUnits.deletedAt)
    );
    const operativeUnits = db
        .select({ total: count() })
        .from(accommodationUnits)
        .where(isOperative);
    const rows = await db
        .select({ date: accommodationOccupancy.date })
        .from(accommodationOccupancy)
        .innerJoin(accommodationUnits, eq(accommodationUnits.id, accommodationOccupancy.unitId))
        .where(
            and(
                eq(accommodationOccupancy.accommodationId, accommodationId),
                eq(accommodationOccupancy.isBlocked, true),
                isOperative,
                from === undefined ? undefined : gte(accommodationOccupancy.date, from),
                to === undefined ? undefined : lt(accommodationOccupancy.date, to)
            )
        )
        .groupBy(accommodationOccupancy.date)
        .having(eq(countDistinct(accommodationOccupancy.unitId), operativeUnits))
        .orderBy(asc(accommodationOccupancy.date));
    return rows.map(({ date }) => date);
}
