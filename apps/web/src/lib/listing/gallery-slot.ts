/**
 * Whether the gallery slot of a venue or experience detail page renders, and with which own
 * MP4 (HOS-3066).
 *
 * The slot holds the photos, the owner's own MP4 and the linked videos. Any ONE of them is
 * enough: a listing whose only media is its own MP4 must still show the player, so the own
 * MP4 counts on its own here and never through the photos.
 *
 * @module lib/listing/gallery-slot
 */
import { readHostedVideo } from '@/lib/api/hosted-video';

/** The own MP4 as the public player reads it. */
export type GallerySlotHostedVideo = ReturnType<typeof readHostedVideo>;

/**
 * Resolves the gallery slot of a detail page.
 *
 * @param input.rawHostedVideo - `hostedVideo` exactly as the public API sent it (unknown).
 * @param input.imageCount - Number of gallery photos.
 * @param input.linkedVideoCount - Number of linked (embedded) videos.
 * @returns The validated own MP4 (or `undefined`) and whether the slot renders.
 */
export function resolveGallerySlot(input: {
    readonly rawHostedVideo: unknown;
    readonly imageCount: number;
    readonly linkedVideoCount: number;
}): { readonly hostedVideo: GallerySlotHostedVideo; readonly show: boolean } {
    const hostedVideo = readHostedVideo(input.rawHostedVideo);
    return {
        hostedVideo,
        show: input.imageCount > 0 || hostedVideo !== undefined || input.linkedVideoCount > 0
    };
}
