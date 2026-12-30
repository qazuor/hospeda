import { ReviewRepliesSection } from '@/components/review-replies/ReviewRepliesSection';
import {
    useAccommodationReviewRepliesQueue,
    useModerateAccommodationReviewReply
} from '@/hooks/use-accommodation-review-reply-moderation';
import {
    type ListingReplyVertical,
    useListingReviewRepliesQueue,
    useModerateListingReviewReply
} from '@/hooks/use-listing-review-reply-moderation';
import { useTranslations } from '@/hooks/use-translations';
import { formatShortDate } from '@/lib/format-helpers';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

function pendingFilters({ page }: { readonly page: number }) {
    return { page, pageSize: 20, moderationState: 'PENDING' } as const;
}

interface PageControls {
    readonly page: number;
    readonly onPageChange: (page: number) => void;
}

interface GlobalReplyQueueProps extends PageControls {
    readonly canOpenTarget: boolean;
}

function ReplyQueueContext({
    createdAt,
    targetHref
}: {
    readonly createdAt: string | Date;
    readonly targetHref?: string;
}) {
    const { t } = useTranslations();
    return (
        <>
            <time
                className="text-muted-foreground text-xs"
                dateTime={typeof createdAt === 'string' ? createdAt : createdAt.toISOString()}
            >
                {formatShortDate({ date: createdAt })}
            </time>
            {targetHref ? (
                <a
                    className="text-xs underline"
                    href={targetHref}
                >
                    {t('admin-pages.reviewQueue.target')}
                </a>
            ) : null}
        </>
    );
}

/** Global pending replies for accommodations. Mount only for permitted operators. */
export function AccommodationRepliesQueue({ canOpenTarget, ...controls }: GlobalReplyQueueProps) {
    const { tPlural } = useTranslations();
    const query = useAccommodationReviewRepliesQueue(pendingFilters(controls));
    const moderate = useModerateAccommodationReviewReply();
    return (
        <ReviewRepliesSection
            {...controls}
            query={query}
            moderate={moderate}
            copy="admin-pages.accommodations.reviews.replies"
            renderRowContext={(reply) => (
                <ReplyQueueContext
                    createdAt={reply.createdAt}
                    targetHref={
                        canOpenTarget
                            ? ADMIN_ROUTES.accommodations.detail.replace(
                                  '$id',
                                  reply.accommodationId
                              )
                            : undefined
                    }
                />
            )}
            heading={
                query.data &&
                tPlural('admin-pages.reviewQueue.replyCount', query.data.pagination.total)
            }
        />
    );
}

/** Global pending replies for venues or experiences. Mount only for permitted operators. */
export function ListingRepliesQueue({
    vertical,
    canOpenTarget,
    ...controls
}: GlobalReplyQueueProps & { readonly vertical: ListingReplyVertical }) {
    const { tPlural } = useTranslations();
    const query = useListingReviewRepliesQueue(vertical, pendingFilters(controls));
    const moderate = useModerateListingReviewReply(vertical);
    const targetPath =
        vertical === 'venue' ? ADMIN_ROUTES.venues.detail : ADMIN_ROUTES.experiences.detail;
    return (
        <ReviewRepliesSection
            {...controls}
            query={query}
            moderate={moderate}
            copy="admin-pages.listingReviewReplies"
            renderRowContext={(reply) => (
                <ReplyQueueContext
                    createdAt={reply.createdAt}
                    targetHref={
                        canOpenTarget ? targetPath.replace('$id', reply.listingId) : undefined
                    }
                />
            )}
            heading={
                query.data &&
                tPlural('admin-pages.reviewQueue.replyCount', query.data.pagination.total)
            }
        />
    );
}
