/**
 * Whether an accommodation may hold an own MP4 (HOS-2033).
 *
 * The accommodation entry point of {@link canUploadListingVideo}: the right comes from
 * `can_upload_accommodation_video`, granted by the OWNER's plan (Professional, Premium) or
 * by a live LISTING-scoped add-on that targets this exact listing (Basico). Owner-derived,
 * never viewer-derived. Fails closed.
 *
 * @module utils/listing-access/accommodation-video-eligibility
 */
import { VerticalEnum } from '@repo/schemas';
import { canUploadListingVideo } from './listing-video-eligibility';

/**
 * Tells whether the owner of an accommodation may host an own video on it.
 *
 * @param input.ownerId - Owner of the listing.
 * @param input.accommodationId - The listing.
 * @returns `{ eligible }`; `false` on any lookup failure.
 */
export async function canUploadAccommodationVideo(input: {
    readonly ownerId: string;
    readonly accommodationId: string;
}): Promise<{ readonly eligible: boolean }> {
    return canUploadListingVideo({
        vertical: VerticalEnum.ACCOMMODATION,
        ownerId: input.ownerId,
        listingId: input.accommodationId
    });
}
