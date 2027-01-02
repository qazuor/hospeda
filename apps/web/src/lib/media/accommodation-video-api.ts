/**
 * @file accommodation-video-api.ts
 * @description Accommodation entry points of the own-MP4 browser client (HOS-2033). The
 * client itself lives in `listing-video-api.ts` and serves the three listing verticals
 * (HOS-3066); these wrappers keep the accommodation call shape.
 */

import type { AccommodationVideoAssetOwner } from '@repo/schemas';
import {
    deleteListingVideo,
    getListingVideo,
    type ListingVideoApiResult,
    type ListingVideoStatus,
    uploadListingVideo
} from './listing-video-api';

/** Result of any call of this client. */
export type AccommodationVideoApiResult<T> = ListingVideoApiResult<T>;

/**
 * Uploads one MP4 to an accommodation with progress.
 *
 * @param input.file - The chosen file.
 * @param input.accommodationId - Target listing.
 * @param input.onProgress - Called with 0-100 while bytes are sent.
 * @returns The stored video, or a typed refusal.
 */
export function uploadAccommodationVideo(input: {
    readonly file: File;
    readonly accommodationId: string;
    readonly onProgress?: (percent: number) => void;
}): Promise<AccommodationVideoApiResult<AccommodationVideoAssetOwner | null>> {
    return uploadListingVideo({
        file: input.file,
        vertical: 'accommodation',
        listingId: input.accommodationId,
        onProgress: input.onProgress
    });
}

/**
 * Reads the live video of an accommodation (owner view).
 *
 * @param input.accommodationId - The listing.
 */
export function getAccommodationVideo(input: {
    readonly accommodationId: string;
}): Promise<AccommodationVideoApiResult<ListingVideoStatus>> {
    return getListingVideo({ vertical: 'accommodation', listingId: input.accommodationId });
}

/**
 * Deletes the live video of an accommodation.
 *
 * @param input.accommodationId - The listing.
 * @param input.assetId - The video id.
 */
export function deleteAccommodationVideo(input: {
    readonly accommodationId: string;
    readonly assetId: string;
}): Promise<AccommodationVideoApiResult<true>> {
    return deleteListingVideo({
        vertical: 'accommodation',
        listingId: input.accommodationId,
        assetId: input.assetId
    });
}
