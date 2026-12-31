import type { AnyColumn, SQL } from 'drizzle-orm';
import { and, eq, isNull } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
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
 * @returns Whether the listing is there: `false` when it was deleted while this waited.
 */
export async function shareListingForCalendarWrite({
    tx,
    accommodationId
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
}): Promise<boolean> {
    const [listing] = await tx
        .select({ deletedAt: accommodations.deletedAt })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('key share');
    return listing !== undefined && listing.deletedAt === null;
}

/**
 * Keeps a listing in the hands of its owner until the transaction ends (HOS-4098).
 *
 * The weaker lock of {@link shareListingForCalendarWrite} lets `owner_id` change underneath; this
 * one makes that change wait. Same place in the lock order: before the unit.
 *
 * @param input.tx - The transaction that writes.
 * @param input.accommodationId - The listing.
 * @param input.ownerId - Who must own it.
 * @returns Whether it is there and still theirs, read after any wait.
 */
export async function holdListingOfOwner({
    tx,
    accommodationId,
    ownerId
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    readonly ownerId: string;
}): Promise<boolean> {
    const listings = await tx
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(
            and(
                eq(accommodations.id, accommodationId),
                eq(accommodations.ownerId, ownerId),
                isNull(accommodations.deletedAt)
            )
        )
        .for('share');
    return listings.length > 0;
}

/**
 * Takes what a calendar write needs before it touches a connection or a day: the listing, shared,
 * and the unit, locked until the transaction ends (HOS-4088).
 *
 * Every writer goes through here, so they all wait in the same order and a sync, a connect and a
 * disconnect of one unit run one at a time.
 *
 * @param input.tx - The transaction that writes.
 * @param input.accommodationId - The listing.
 * @param input.unitId - The unit, or `null` for a common listing.
 * @returns Whether the write may go on: `false` when the unit is deleted or of another listing.
 */
export async function lockCalendarScope({
    tx,
    accommodationId,
    unitId
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    readonly unitId: string | null;
}): Promise<boolean> {
    await shareListingForCalendarWrite({ tx, accommodationId });
    if (unitId === null) return true;
    const units = await tx
        .select({ id: accommodationUnits.id })
        .from(accommodationUnits)
        .where(
            and(
                eq(accommodationUnits.id, unitId),
                eq(accommodationUnits.accommodationId, accommodationId),
                isNull(accommodationUnits.deletedAt)
            )
        )
        .for('update');
    return units.length > 0;
}
