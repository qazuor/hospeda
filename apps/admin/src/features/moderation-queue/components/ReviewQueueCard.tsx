import { useTranslations } from '@/hooks/use-translations';
import { formatShortDate } from '@/lib/format-helpers';
import type { ReviewQueueItem } from '../hooks/useReviewQueue';

/** Shows the review, its current moderation state and the reviewed listing. */
export function ReviewQueueCard({
    item,
    canOpenTarget
}: {
    readonly item: ReviewQueueItem;
    readonly canOpenTarget: boolean;
}) {
    const { t } = useTranslations();
    return (
        <div className="space-y-2">
            {item.title ? <h3 className="font-medium">{item.title}</h3> : null}
            {item.content ? <p className="whitespace-pre-wrap">{item.content}</p> : null}
            <p>{t('admin-pages.reviewQueue.rating', { rating: item.rating })}</p>
            <p>{item.authorName ?? t('admin-pages.reviewQueue.unknownAuthor')}</p>
            <time dateTime={item.createdAt}>{formatShortDate({ date: item.createdAt })}</time>
            <p>{t(`admin-pages.reviewQueue.${item.moderationState}`)}</p>
            {canOpenTarget ? (
                <a
                    className="underline"
                    href={item.target.href}
                >
                    {item.target.label ?? t('admin-pages.reviewQueue.target')}
                </a>
            ) : (
                <p>{item.target.label ?? t('admin-pages.reviewQueue.target')}</p>
            )}
        </div>
    );
}
