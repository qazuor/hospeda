/**
 * Public projection of the own MP4 of an accommodation (HOS-2033).
 *
 * A video is public only when ALL hold: the row is READY, APPROVED and not deleted, and the
 * OWNER still holds the upload entitlement (plan or listing add-on). The check is
 * owner-derived, never viewer-derived: the payload is shared-cached with no auth in its key.
 * Any failure answers `undefined`, so the payload simply carries no video (fail closed).
 *
 * @module utils/accommodation-video/public-hosted-video
 */
import { accommodationVideoAssetModel } from '@repo/db';
import { supportsVideoDelivery } from '@repo/media/server';
import type { AccommodationHostedVideoPublic } from '@repo/schemas';
import { getMediaProvider } from '../../services/media';
import { canUploadAccommodationVideo } from '../listing-access/accommodation-video-eligibility';
import { apiLogger } from '../logger';

/**
 * @param input.accommodationId - The listing being read.
 * @param input.ownerId - Its owner (from the already loaded row).
 * @returns The public video, or `undefined`.
 */
export async function resolvePublicHostedVideo(input: {
    readonly accommodationId: string;
    readonly ownerId: string | null | undefined;
}): Promise<AccommodationHostedVideoPublic | undefined> {
    if (!input.ownerId) return undefined;
    try {
        const provider = getMediaProvider();
        if (provider === null || !supportsVideoDelivery(provider)) return undefined;
        const row = await accommodationVideoAssetModel.findPublicCandidate({
            accommodationId: input.accommodationId
        });
        if (row === null || row.durationMs === null || row.width === null || row.height === null) {
            return undefined;
        }
        const { eligible } = await canUploadAccommodationVideo({
            ownerId: input.ownerId,
            accommodationId: input.accommodationId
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
            { accommodationId: input.accommodationId, error },
            'public-hosted-video: lookup failed, serving no video'
        );
        return undefined;
    }
}
