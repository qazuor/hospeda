/**
 * @file hosted-video.ts
 * @description Reads the API's `hostedVideo` projection of a listing: accommodation (HOS-2033),
 * venue and experience (HOS-3066) share it.
 *
 * Its own file on purpose: the `https:` check below gates a media `src` and `poster`, never
 * an `href`, so it is the one narrow exemption of the outbound-href scheme guard instead of a
 * blanket exemption for `transforms.ts`.
 */

import type { AccommodationDetailData } from '@/data/types';

/**
 * Reads the API's `hostedVideo` projection. Anything that is not a complete projection with
 * https URLs is dropped: the page renders no player rather than a broken one.
 *
 * @param raw - The raw `hostedVideo` value of the API payload.
 * @returns The typed projection, or `undefined`.
 */
export function readHostedVideo(raw: unknown): AccommodationDetailData['media']['hostedVideo'] {
    if (!raw || typeof raw !== 'object') return undefined;
    const value = raw as Record<string, unknown>;
    const { durationSeconds, width, height, playbackUrl, posterUrl } = value;
    if (
        typeof durationSeconds !== 'number' ||
        typeof width !== 'number' ||
        typeof height !== 'number' ||
        typeof playbackUrl !== 'string' ||
        typeof posterUrl !== 'string' ||
        !playbackUrl.startsWith('https://') ||
        !posterUrl.startsWith('https://')
    ) {
        return undefined;
    }
    return { durationSeconds, width, height, playbackUrl, posterUrl };
}
