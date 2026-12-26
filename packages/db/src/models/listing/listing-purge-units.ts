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
