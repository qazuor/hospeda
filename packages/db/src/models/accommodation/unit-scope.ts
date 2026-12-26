import type { AnyColumn, SQL } from 'drizzle-orm';
import { eq, isNull } from 'drizzle-orm';

/**
 * Builds the condition that matches the rows of ONE unit, or of a common listing (HOS-55).
 *
 * `eq(column, null)` renders `= NULL`, which matches nothing, so a common listing
 * (`unitId: null`) needs `IS NULL`. Every query scoped by unit goes through here.
 *
 * @param input.column - The nullable `unit_id` column of the queried table.
 * @param input.unitId - The unit, or `null` for a common listing.
 * @returns The SQL condition.
 */
export function matchesUnit({
    column,
    unitId
}: {
    readonly column: AnyColumn;
    readonly unitId: string | null;
}): SQL {
    return unitId === null ? isNull(column) : eq(column, unitId);
}
