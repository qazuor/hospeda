/**
 * Occupancy of a multi-unit listing as a whole (HOS-4090), and of one of its units.
 */
import type { OccupancySourceEnum } from '@repo/schemas';
import { and, asc, count, countDistinct, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { matchesUnit } from './unit-scope.ts';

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

/**
 * Deletes the days one external calendar imported into one unit, or into a common listing, from a
 * date on. Earlier days, other units and other sources stay.
 *
 * Call it after `lockCalendarScope`: a sync of the same unit would insert them again.
 *
 * @param input.tx - The transaction that holds the lock.
 * @param input.accommodationId - The listing.
 * @param input.unitId - The unit, or `null` for a common listing.
 * @param input.source - The calendar the days came from.
 * @param input.fromDate - Inclusive lower bound, `YYYY-MM-DD`.
 * @returns How many days were deleted.
 */
export async function deleteFutureSyncOccupancy({
    tx,
    accommodationId,
    unitId,
    source,
    fromDate
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    readonly unitId: string | null;
    readonly source: OccupancySourceEnum;
    readonly fromDate: string;
}): Promise<number> {
    const deleted = await tx
        .delete(accommodationOccupancy)
        .where(
            and(
                eq(accommodationOccupancy.accommodationId, accommodationId),
                matchesUnit({ column: accommodationOccupancy.unitId, unitId }),
                eq(accommodationOccupancy.source, source),
                gte(accommodationOccupancy.date, fromDate)
            )
        )
        .returning({ id: accommodationOccupancy.id });
    return deleted.length;
}

/** An occupied day of a unit, without anything of the guest. */
export interface UnitOccupiedDay {
    readonly unitId: string;
    /** `YYYY-MM-DD`. */
    readonly date: string;
    readonly source: OccupancySourceEnum;
}

/** Some units of one listing, from a date on. */
interface UnitsFromDate {
    /** The transaction that holds the lock of the units. */
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    readonly unitIds: readonly string[];
    /** Inclusive lower bound, `YYYY-MM-DD`. */
    readonly fromDate: string;
}

/** Matches the rows of {@link UnitsFromDate}, of any source: what is read is what is deleted. */
const inUnitsFromDate = ({ accommodationId, unitIds, fromDate }: Omit<UnitsFromDate, 'tx'>) =>
    and(
        eq(accommodationOccupancy.accommodationId, accommodationId),
        inArray(accommodationOccupancy.unitId, [...unitIds]),
        gte(accommodationOccupancy.date, fromDate)
    );

/**
 * Reads the occupied days of several units from a date on, of any source (HOS-4475).
 *
 * @param input - {@link UnitsFromDate}
 * @returns A row per unit, day and source, by date, unit and source.
 */
export async function findFutureUnitOccupancy({
    tx,
    ...units
}: UnitsFromDate): Promise<UnitOccupiedDay[]> {
    const { unitId, date, source } = accommodationOccupancy;
    const rows = await tx
        .select({ unitId, date, source })
        .from(accommodationOccupancy)
        .where(inUnitsFromDate(units))
        .orderBy(asc(date), asc(unitId), asc(source));
    // TYPE-WORKAROUND: the column is nullable, but the condition only matches rows with a unit.
    return rows as UnitOccupiedDay[];
}

/**
 * Deletes what {@link findFutureUnitOccupancy} reads. Earlier days stay.
 *
 * @param input - {@link UnitsFromDate}
 */
export async function deleteFutureUnitOccupancy({ tx, ...units }: UnitsFromDate): Promise<void> {
    await tx.delete(accommodationOccupancy).where(inUnitsFromDate(units));
}
