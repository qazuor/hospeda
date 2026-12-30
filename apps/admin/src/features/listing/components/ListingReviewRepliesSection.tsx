import {
    ReviewRepliesSection,
    useReviewRepliesSectionState
} from '@/components/review-replies/ReviewRepliesSection';
import {
    type ListingReplyVertical,
    useListingReviewRepliesQueue,
    useModerateListingReviewReply
} from '@/hooks/use-listing-review-reply-moderation';

/** Moderates replies attached to one venue or experience, including already published replies. */
export function ListingReviewRepliesSection({
    vertical,
    listingId
}: {
    readonly vertical: ListingReplyVertical;
    readonly listingId: string;
}) {
    const { filters, ...controls } = useReviewRepliesSectionState();
    const query = useListingReviewRepliesQueue(vertical, { listingId, ...filters });
    const moderate = useModerateListingReviewReply(vertical);

    return (
        <ReviewRepliesSection
            {...controls}
            copy="admin-pages.listingReviewReplies"
            query={query}
            moderate={moderate}
        />
    );
}
