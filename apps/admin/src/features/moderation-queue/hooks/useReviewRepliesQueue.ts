import {
    useAccommodationReviewRepliesQueue,
    useModerateAccommodationReviewReply
} from '@/hooks/use-accommodation-review-reply-moderation';
import {
    type ListingReplyVertical,
    useListingReviewRepliesQueue,
    useModerateListingReviewReply
} from '@/hooks/use-listing-review-reply-moderation';

function pendingFilters({ page }: { readonly page: number }) {
    return { page, pageSize: 20, moderationState: 'PENDING' } as const;
}

/** Reads and moderates the global pending accommodation replies, in API order. */
export function usePendingAccommodationReplies(input: { readonly page: number }) {
    const query = useAccommodationReviewRepliesQueue(pendingFilters(input));
    const moderate = useModerateAccommodationReviewReply();
    return { query, moderate };
}

/** Reads and moderates the global pending replies for one listing vertical, in API order. */
export function usePendingListingReplies(input: {
    readonly page: number;
    readonly vertical: ListingReplyVertical;
}) {
    const query = useListingReviewRepliesQueue(input.vertical, pendingFilters(input));
    const moderate = useModerateListingReviewReply(input.vertical);
    return { query, moderate };
}
