/**
 * Whose is a photo of `accommodation_media`: of the listing, of one of its unit groups or of one of
 * its common areas (HOS-55).
 *
 * @module services/accommodation-unit/photo-owner
 */
import { accommodations, type DrizzleClient, eq } from '@repo/db';
import type { AccommodationFamily, AccommodationMedia } from '@repo/schemas';

/**
 * Reads the unit group a photo belongs to.
 *
 * @param input.photo - A row of the media model
 * @returns The id of the group, or `null` when the photo is of the general gallery
 */
export function readPhotoUnitGroupId({
    photo
}: {
    readonly photo: AccommodationMedia;
}): string | null {
    // TYPE-WORKAROUND: the row carries `unitGroupId`, which the entity schema does not declare.
    return (photo as { readonly unitGroupId?: string | null }).unitGroupId ?? null;
}

/**
 * Locks the listing of a photo until the transaction ends. Whoever changes the photos of a complex
 * or hotel takes it first, so no count, order or common area changes in the middle. It checks no
 * permission: the caller already did.
 *
 * @param input.accommodationId - The listing
 * @param input.tx - The transaction of the change
 * @returns Its family; `SINGLE` for a common listing
 */
export async function lockPhotoListing({
    accommodationId,
    tx
}: {
    readonly accommodationId: string;
    readonly tx: DrizzleClient;
}): Promise<AccommodationFamily> {
    const [row] = await tx
        .select({ family: accommodations.family })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('update');
    return row?.family ?? 'SINGLE';
}
