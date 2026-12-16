/**
 * Public projection of the own MP4 of a venue or an experience (HOS-3066), with the rules of
 * the accommodation one (HOS-2033).
 *
 * A video is public only when ALL hold: the row is READY, APPROVED and not deleted, and the
 * OWNER still holds the upload key of THAT vertical (plan or listing add-on). Owner-derived,
 * never viewer-derived: the payload is shared-cached with no auth in its key. Any failure
 * answers `undefined`, so the payload simply carries no video (fail closed).
 *
 * @module utils/listing-video/public-hosted-video
 */
import { supportsVideoDelivery } from '@repo/media/server';
import type { ListingHostedVideoPublic } from '@repo/schemas';
import {
    getListingVideoModel,
    type ListingVideoStoreVertical
} from '../../services/listing-video/listing-video-store';
import { getMediaProvider } from '../../services/media';
import { isPublicVideoRow } from '../accommodation-video/public-hosted-video';
import { canUploadListingVideo } from '../listing-access/listing-video-eligibility';
import { apiLogger } from '../logger';

/**
 * @param input.vertical - Venue or experience.
 * @param input.listingId - The listing being read.
 * @param input.ownerId - Its owner (from the already loaded row).
 * @returns The public video, or `undefined`.
 */
export async function resolvePublicListingHostedVideo(input: {
    readonly vertical: ListingVideoStoreVertical;
    readonly listingId: string;
    readonly ownerId: string | null | undefined;
}): Promise<ListingHostedVideoPublic | undefined> {
    if (!input.ownerId) return undefined;
    try {
        const provider = getMediaProvider();
        if (provider === null || !supportsVideoDelivery(provider)) return undefined;
        const row = await getListingVideoModel({ vertical: input.vertical }).findPublicCandidate({
            listingId: input.listingId
        });
        if (row === null || !isPublicVideoRow(row)) return undefined;
        const { eligible } = await canUploadListingVideo({
            vertical: input.vertical,
            ownerId: input.ownerId,
            listingId: input.listingId
        });
        if (!eligible) return undefined;
        const delivery = provider.buildVideoDelivery({ publicId: row.providerPublicId });
        return {
            id: row.id,
            durationSeconds: Math.max(1, Math.round(row.durationMs / 1000)),
            width: row.width,
            height: row.height,
            playbackUrl: delivery.playbackUrl,
            posterUrl: delivery.posterUrl
        };
    } catch (error) {
        apiLogger.warn(
            { vertical: input.vertical, listingId: input.listingId, error },
            'public-listing-hosted-video: lookup failed, serving no video'
        );
        return undefined;
    }
}
