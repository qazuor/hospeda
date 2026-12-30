import { ReviewRepliesSection } from '@/components/review-replies/ReviewRepliesSection';
import type { ListingReplyVertical } from '@/hooks/use-listing-review-reply-moderation';
import { useTranslations } from '@/hooks/use-translations';
import {
    usePendingAccommodationReplies,
    usePendingListingReplies
} from '../hooks/useReviewRepliesQueue';

interface PageControls {
    readonly page: number;
    readonly onPageChange: (page: number) => void;
}

/** Global pending replies for accommodations. Mount only for permitted operators. */
export function AccommodationRepliesQueue(controls: PageControls) {
    const { tPlural } = useTranslations();
    const result = usePendingAccommodationReplies(controls);
    return (
        <ReviewRepliesSection
            {...controls}
            {...result}
            copy="admin-pages.accommodations.reviews.replies"
            heading={
                result.query.data &&
                tPlural('admin-pages.reviewQueue.replyCount', result.query.data.pagination.total)
            }
        />
    );
}

/** Global pending replies for venues or experiences. Mount only for permitted operators. */
export function ListingRepliesQueue({
    vertical,
    ...controls
}: PageControls & { readonly vertical: ListingReplyVertical }) {
    const { tPlural } = useTranslations();
    const result = usePendingListingReplies({ ...controls, vertical });
    return (
        <ReviewRepliesSection
            {...controls}
            {...result}
            copy="admin-pages.listingReviewReplies"
            heading={
                result.query.data &&
                tPlural('admin-pages.reviewQueue.replyCount', result.query.data.pagination.total)
            }
        />
    );
}
