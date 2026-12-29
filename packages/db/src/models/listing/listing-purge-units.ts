import { sql } from 'drizzle-orm';
import type { DrizzleClient } from '../../types.ts';

/** The listing being purged, inside the purge transaction. */
interface PurgeUnitsArgs {
    readonly tx: DrizzleClient;
    readonly listingId: string;
}

/**
 * Detaches every photo of the listing from its unit group or common area.
 *
 * The photo rows outlive the purge transaction (they wait for the remote file to be deleted)
 * and their foreign keys are `NO ACTION`: without this, deleting the groups and the areas
 * aborts the whole purge. It runs in the transaction that marks the same rows, so no reader
 * ever sees a group photo as one of the listing.
 */
async function detachPhotos({ tx, listingId }: PurgeUnitsArgs): Promise<void> {
    await tx.execute(sql`
        UPDATE accommodation_media
        SET unit_group_id = NULL, common_area_id = NULL
        WHERE accommodation_id = ${listingId}
          AND (unit_group_id IS NOT NULL OR common_area_id IS NOT NULL)`);
}

/**
 * Blanks what every conversion of the listing copied from it, as the target or as one of the
 * sources. The conversion stays, with its status, as the record of the procedure.
 */
async function blankConversions({ tx, listingId }: PurgeUnitsArgs): Promise<void> {
    await tx.execute(sql`
        UPDATE accommodation_conversion
        SET plan = NULL, snapshot = NULL, note = NULL
        WHERE target_accommodation_id = ${listingId}
           OR id IN (
                SELECT conversion_id FROM accommodation_conversion_source
                WHERE accommodation_id = ${listingId})`);
}

/**
 * Prepares the units of an accommodation for its purge (HOS-55): detaches the photos and
 * blanks the conversions. The rows of units, groups and areas are deleted afterwards by the
 * content table list. On a `SINGLE` listing without conversions it changes nothing.
 *
 * @param args.tx - The purge transaction.
 * @param args.listingId - The accommodation being purged.
 */
export async function releaseUnitContent(args: PurgeUnitsArgs): Promise<void> {
    await detachPhotos(args);
    await blankConversions(args);
}

/**
 * Marks every calendar connection of the listing for the revocation at its provider. The daily
 * retry closes the marked ones, and the unit scope trigger lets them name a unit that is gone.
 *
 * @param args.tx - The transaction of the change.
 * @param args.listingId - The accommodation.
 * @param args.at - When it was marked.
 * @returns The connections marked now.
 */
export async function markCalendarConnections({
    tx,
    listingId,
    at
}: PurgeUnitsArgs & { readonly at: Date }): Promise<
    readonly { readonly id: string; readonly provider: string }[]
> {
    const result = await tx.execute(sql<{ id: string; provider: string }>`
        UPDATE accommodation_calendar_sync
        SET remote_deletion_pending_at = ${at}, is_active = false
        WHERE accommodation_id = ${listingId} AND remote_deletion_pending_at IS NULL
        RETURNING id, provider`);
    return result.rows.map((row) => ({ id: String(row.id), provider: String(row.provider) }));
}

/**
 * Deletes the units, groups and common areas of a complex or hotel that becomes a common listing
 * (HOS-55). The occupancy and the export links of the units go by cascade.
 *
 * The photos of the groups are marked for the deletion of their file. The ones of the listing and
 * of its common areas stay in the general gallery, without a label.
 *
 * @param args.tx - The transaction of the change, holding the listing.
 * @param args.listingId - The complex or hotel.
 * @param args.at - When its photos and calendars were marked.
 */
export async function discardUnits({
    tx,
    listingId,
    at
}: PurgeUnitsArgs & { readonly at: Date }): Promise<void> {
    await markCalendarConnections({ tx, listingId, at });
    // Before detaching them: afterwards nothing tells them from the photos of the listing.
    await tx.execute(sql`
        UPDATE accommodation_media
        SET remote_deletion_pending_at = ${at}
        WHERE accommodation_id = ${listingId}
          AND unit_group_id IS NOT NULL
          AND remote_deletion_pending_at IS NULL`);
    await detachPhotos({ tx, listingId });
    await tx.execute(sql`DELETE FROM accommodation_unit WHERE accommodation_id = ${listingId}`);
    await tx.execute(
        sql`DELETE FROM accommodation_unit_group WHERE accommodation_id = ${listingId}`
    );
    await tx.execute(
        sql`DELETE FROM accommodation_common_area WHERE accommodation_id = ${listingId}`
    );
}
