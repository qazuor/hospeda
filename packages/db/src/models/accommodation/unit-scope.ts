import type { AnyColumn, SQL } from 'drizzle-orm';
import { eq, isNull } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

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

/**
 * Shares the listing of a calendar write until the transaction ends (HOS-55).
 *
 * The insert of an occupied day shares it anyway, through its foreign key, but too late: the unit
 * scope trigger read the family before, so a change of family committed in between leaves a day
 * without its unit. Taken first, it also keeps the lock order: listing, unit, connection, days.
 *
 * @param input.tx - The transaction that writes.
 * @param input.accommodationId - The listing.
 */
export async function shareListingForCalendarWrite({
    tx,
    accommodationId
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
}): Promise<void> {
    await tx
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('key share');
}
