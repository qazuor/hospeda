import { getMediaUrl } from '@repo/media';
import type { AdminPendingListingPhoto } from '@repo/schemas';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';
import { formatShortDate } from '@/lib/format-helpers';

/** Shows the pending image and its listing, ownership and upload context. */
export function PhotoReviewCard({ item }: { readonly item: AdminPendingListingPhoto }) {
    const { t } = useTranslations();
    const unknown = t('admin-pages.photoQueue.unknown');
    return (
        <div className="space-y-2">
            <h3 className="font-medium">{item.listing.name}</h3>
            {item.isCoverProposal && <p>{t('admin-pages.photoQueue.coverProposal')}</p>}
            <img
                className="max-h-72 rounded-md object-contain"
                src={getMediaUrl(item.url, { preset: 'gallery' })}
                alt={item.alt || item.caption || item.listing.name}
                loading="lazy"
            />
            <p>{t('admin-pages.photoQueue.owner', { name: item.owner.displayName ?? unknown })}</p>
            {item.uploadedBy && !item.uploadedBy.displayName ? (
                <div className="flex flex-wrap items-start gap-1">
                    <span>{t('admin-pages.photoQueue.uploaderLabel')}</span>
                    <EntityRef
                        entity={{
                            type: 'user',
                            id: item.uploadedBy.id,
                            status: 'ok',
                            name: null,
                            context: []
                        }}
                    />
                </div>
            ) : (
                <p>
                    {t('admin-pages.photoQueue.uploader', {
                        name: item.uploadedBy?.displayName ?? unknown
                    })}
                </p>
            )}
            <time dateTime={item.createdAt}>{formatShortDate({ date: item.createdAt })}</time>
        </div>
    );
}
