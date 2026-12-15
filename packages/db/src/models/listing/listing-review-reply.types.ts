import type { ListingReviewReply } from '@repo/schemas';

/** A review received on a venue or experience, joined with its live reply (HOS-2707). */
export interface ListingReceivedReviewRow {
    readonly id: string;
    readonly title: string | null;
    readonly content: string | null;
    readonly averageRating: number;
    readonly createdAt: Date;
    readonly reviewerDisplayName: string | null;
    readonly reviewerFirstName: string | null;
    readonly reviewerLastName: string | null;
    readonly replyId: string | null;
    readonly replyContent: string | null;
    readonly replyModerationState: ListingReviewReply['moderationState'] | null;
    readonly replyCreatedAt: Date | null;
    readonly replyEditedAt: Date | null;
}

/**
 * A received review plus the listing it is on, for the owner-wide list that spans
 * every venue or experience the owner has (HOS-3050).
 */
export interface ListingOwnerReceivedReviewRow extends ListingReceivedReviewRow {
    readonly listingId: string;
    readonly listingName: string;
    readonly listingSlug: string;
}

/** An owner reply as the admin moderation queue reads it, joined with its review. */
export interface ListingAdminReplyRow {
    readonly id: string;
    readonly reviewId: string;
    readonly content: string;
    readonly moderationState: ListingReviewReply['moderationState'];
    readonly moderationReason: string | null;
    readonly moderatedAt: Date | null;
    readonly createdAt: Date;
    readonly editedAt: Date | null;
    readonly listingId: string;
    readonly reviewTitle: string | null;
    readonly reviewContent: string | null;
    readonly reviewAverageRating: number;
    readonly reviewerName: string | null;
}

/** A reply the public page may show. */
export interface ListingPublicReplyRow {
    readonly reviewId: string;
    readonly content: string;
    readonly createdAt: Date;
    readonly editedAt: Date | null;
}

/** An owner reply as its own author sees it: live, in ANY moderation state. */
export interface ListingOwnerViewReplyRow {
    readonly id: string;
    readonly reviewId: string;
    readonly content: string;
    readonly moderationState: ListingReviewReply['moderationState'];
    readonly createdAt: Date;
    readonly editedAt: Date | null;
}
