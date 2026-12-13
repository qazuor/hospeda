/**
 * Resolves the media provider that can host video (HOS-2033).
 */
import { supportsVideoDelivery } from '@repo/media/server';
import type { VideoProvider } from '../../services/accommodation-video/accommodation-video.service';
import { getMediaProvider } from '../../services/media';

/** Resolves the media provider when it can host video, or `null`. */
export const resolveVideoProvider = (): VideoProvider | null => {
    const provider = getMediaProvider();
    return provider !== null && supportsVideoDelivery(provider) ? provider : null;
};
