/** Protected endpoints for the host's reply to a review (HOS-2199). */
import type {
    AccommodationReviewReplyOwner,
    ListingOwnerReceivedReview,
    ListingReceivedReview,
    ListingReviewReplyOwner,
    OwnerReceivedReview,
    OwnerReceivedReviewsQuery
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const PROTECTED = '/api/v1/protected';

/** The owner's received-reviews page, as the API returns it. */
export interface ReceivedReviewsPage {
    readonly items: readonly OwnerReceivedReview[];
    readonly total: number;
    /** Whether the owner's plan sells `respond_reviews`. */
    readonly canRespond: boolean;
}

/** Reviews received on the owner's accommodations, and the reply write endpoints. */
export const reviewRepliesApi = {
    /** List reviews received on the caller's accommodations, with their live reply. */
    listReceived(
        params: Partial<
            Pick<OwnerReceivedReviewsQuery, 'page' | 'pageSize' | 'accommodationId'>
        > & {
            readonly unanswered?: boolean;
        }
    ): Promise<ApiResult<ReceivedReviewsPage>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/users/me/received-reviews`,
            params: { ...params, unanswered: params.unanswered ? 'true' : undefined }
        });
    },

    /** Publish the host's reply to a review of an own accommodation. */
    create({
        accommodationId,
        reviewId,
        content
    }: {
        readonly accommodationId: string;
        readonly reviewId: string;
        readonly content: string;
    }): Promise<ApiResult<AccommodationReviewReplyOwner>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${accommodationId}/reviews/${reviewId}/reply`,
            body: { content }
        });
    },

    /** Rewrite the host's live reply. */
    update({
        accommodationId,
        reviewId,
        content
    }: {
        readonly accommodationId: string;
        readonly reviewId: string;
        readonly content: string;
    }): Promise<ApiResult<AccommodationReviewReplyOwner>> {
        return apiClient.patch({
            path: `${PROTECTED}/accommodations/${accommodationId}/reviews/${reviewId}/reply`,
            body: { content }
        });
    },

    /** Soft-delete the host's live reply. */
    remove({
        accommodationId,
        reviewId
    }: {
        readonly accommodationId: string;
        readonly reviewId: string;
    }): Promise<ApiResult<{ readonly deleted: true }>> {
        return apiClient.delete({
            path: `${PROTECTED}/accommodations/${accommodationId}/reviews/${reviewId}/reply`
        });
    }
};

/** The verticals whose owners answer reviews listing by listing (HOS-2707). */
export type ListingReplyVertical = 'venue' | 'experience';

/** API path segment of each vertical. */
const LISTING_SEGMENT: Readonly<Record<ListingReplyVertical, string>> = {
    venue: 'venues',
    experience: 'experiences'
};

/** One listing's received-reviews page, as the API returns it. */
export interface ListingReceivedReviewsPage {
    readonly items: readonly ListingReceivedReview[];
    readonly total: number;
    /** Whether the owner's plan sells `respond_reviews`. */
    readonly canRespond: boolean;
}

/** The owner-wide received-reviews page: every listing of one vertical (HOS-3050). */
export interface ListingOwnerReceivedReviewsPage {
    readonly items: readonly ListingOwnerReceivedReview[];
    readonly total: number;
    /** Whether the owner's plan sells `respond_reviews`. */
    readonly canRespond: boolean;
}

/** Path of one review's reply of a venue or experience. */
function listingReplyPath(input: {
    readonly vertical: ListingReplyVertical;
    readonly listingId: string;
    readonly reviewId: string;
}): string {
    return `${PROTECTED}/${LISTING_SEGMENT[input.vertical]}/${input.listingId}/reviews/${input.reviewId}/reply`;
}

/** Reviews received on one venue or experience, and the reply write endpoints (HOS-2707). */
export const listingReviewRepliesApi = {
    /** List the reviews received on ONE of the caller's listings, with their live reply. */
    listReceived({
        vertical,
        listingId,
        page,
        pageSize,
        unanswered
    }: {
        readonly vertical: ListingReplyVertical;
        readonly listingId: string;
        readonly page?: number;
        readonly pageSize?: number;
        readonly unanswered?: boolean;
    }): Promise<ApiResult<ListingReceivedReviewsPage>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/${LISTING_SEGMENT[vertical]}/${listingId}/reviews/received`,
            params: { page, pageSize, unanswered: unanswered ? 'true' : undefined }
        });
    },

    /**
     * List the reviews received on ALL the caller's listings of one vertical, each
     * with the listing it is on and its live reply (HOS-3050).
     */
    listReceivedByOwner({
        vertical,
        page,
        pageSize,
        unanswered
    }: {
        readonly vertical: ListingReplyVertical;
        readonly page?: number;
        readonly pageSize?: number;
        readonly unanswered?: boolean;
    }): Promise<ApiResult<ListingOwnerReceivedReviewsPage>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/users/me/received-listing-reviews`,
            params: { vertical, page, pageSize, unanswered: unanswered ? 'true' : undefined }
        });
    },

    /** Publish the owner's reply to a review of an own listing. */
    create(args: {
        readonly vertical: ListingReplyVertical;
        readonly listingId: string;
        readonly reviewId: string;
        readonly content: string;
    }): Promise<ApiResult<ListingReviewReplyOwner>> {
        return apiClient.postProtected({
            path: listingReplyPath(args),
            body: { content: args.content }
        });
    },

    /** Rewrite the owner's live reply. */
    update(args: {
        readonly vertical: ListingReplyVertical;
        readonly listingId: string;
        readonly reviewId: string;
        readonly content: string;
    }): Promise<ApiResult<ListingReviewReplyOwner>> {
        return apiClient.patch({ path: listingReplyPath(args), body: { content: args.content } });
    },

    /** Soft-delete the owner's live reply. */
    remove(args: {
        readonly vertical: ListingReplyVertical;
        readonly listingId: string;
        readonly reviewId: string;
    }): Promise<ApiResult<{ readonly deleted: true }>> {
        return apiClient.delete({ path: listingReplyPath(args) });
    }
};
