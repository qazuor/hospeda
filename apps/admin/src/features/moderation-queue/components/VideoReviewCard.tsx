import { useTranslations } from '@/hooks/use-translations';
import { formatShortDate } from '@/lib/format-helpers';
import type { VideoQueueItem } from '../hooks/useVideoReviewQueue';

/** Displays the private preview and the context needed to review a video. */
export function VideoReviewCard({ item }: { readonly item: VideoQueueItem }) {
    const { t } = useTranslations();
    return (
        <div className="space-y-2">
            <h3 className="font-medium">{item.listing.name}</h3>
            <p>{item.owner.displayName ?? t('admin-pages.videoQueue.unknownOwner')}</p>
            <time dateTime={item.createdAt}>{formatShortDate({ date: item.createdAt })}</time>
            {item.previewUrl ? (
                // biome-ignore lint/a11y/useMediaCaption: Uploaded previews have no caption track; moderators review the original asset.
                <video
                    controls
                    preload="none"
                    src={item.previewUrl}
                    className="max-h-72 w-full"
                />
            ) : (
                <p>{t('admin-pages.videoQueue.noPreview')}</p>
            )}
        </div>
    );
}
