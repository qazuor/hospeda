import {
    ReviewRepliesSection,
    useReviewRepliesSectionState
} from '@/components/review-replies/ReviewRepliesSection';
import {
    useAccommodationReviewRepliesQueue,
    useModerateAccommodationReviewReply
} from '@/hooks/use-accommodation-review-reply-moderation';

/** Moderates replies attached to one accommodation, including already published replies. */
export function AccommodationReviewRepliesSection({
    accommodationId
}: {
    readonly accommodationId: string;
}) {
    const { filters, ...controls } = useReviewRepliesSectionState();
    const query = useAccommodationReviewRepliesQueue({ accommodationId, ...filters });
    const moderate = useModerateAccommodationReviewReply();

    return (
        <ReviewRepliesSection
            {...controls}
            copy="admin-pages.accommodations.reviews.replies"
            query={query}
            moderate={moderate}
        />
    );
}
