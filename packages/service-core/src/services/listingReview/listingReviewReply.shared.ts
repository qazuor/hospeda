/**
 * @file listingReviewReply.shared.ts
 * @description Constants, input schemas and helpers of the venue and experience
 * review reply services (HOS-2707), kept apart so the service file stays focused
 * on its methods. Same rules as `accommodationReviewReply.shared.ts`.
 */

import { moderateText } from '@repo/content-moderation';
import {
    ListingReceivedReviewsQuerySchema,
    ListingReviewReplyContentSchema,
    ModerationStatusEnum
} from '@repo/schemas';
import { z } from 'zod';
import { getThresholdForContext } from '../contentModeration/get-threshold-for-context';
import { resolveInitialModerationState } from '../moderation/review-moderation.helpers';

export {
    isUniqueViolation,
    REVIEW_NOT_FOUND_MESSAGE
} from '../accommodationReview/accommodationReviewReply.shared';

/** What `prepareReply` answers: the review that would be answered, for the preview. */
export interface PreparedListingReviewReply {
    /** Public name of the listing the review is on. */
    readonly listingName: string;
    /** The review that would be answered. Its text is a third party's. */
    readonly review: {
        readonly id: string;
        /** The author's user id, only so the caller can resolve a display name. */
        readonly reviewerId: string | null;
        readonly title: string | null;
        readonly content: string | null;
        readonly averageRating: number;
        readonly createdAt: Date;
    };
}

/** A uuid, with the shared invalid-uuid message. */
const uuidSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/** Input of `respond` and `editReply`. */
export const writeReplyInputSchema = z.object({
    listingId: uuidSchema,
    reviewId: uuidSchema,
    content: ListingReviewReplyContentSchema
});
/** Input of `prepareReply` and `deleteReply`. */
export const reviewIdInputSchema = z.object({ listingId: uuidSchema, reviewId: uuidSchema });
/** Input of `moderateReply`. */
export const moderateReplyInputSchema = z.object({
    id: uuidSchema,
    decision: z.enum([ModerationStatusEnum.APPROVED, ModerationStatusEnum.REJECTED]),
    reason: z.string().max(1000).optional()
});
/** Input of `listReceived`. */
export const receivedInputSchema = ListingReceivedReviewsQuerySchema.extend({
    listingId: uuidSchema
});

/** Input of `listReceivedByOwner`: the per-listing query without the listing. */
export const receivedByOwnerInputSchema = ListingReceivedReviewsQuerySchema;

/**
 * The state an owner reply written now is born in: APPROVED unless the content
 * filter flags it (or the moderation engine is degraded).
 *
 * @param content - The reply text
 * @returns The initial moderation state
 */
export async function resolveListingReplyModerationState(
    content: string
): Promise<ModerationStatusEnum> {
    const [moderationResult, thresholds] = await Promise.all([
        moderateText({ text: content, context: 'review' }),
        getThresholdForContext({ context: 'review' })
    ]);
    return resolveInitialModerationState({
        entityType: 'listingReply',
        verificationLevel: 'none',
        moderationScore: moderationResult.score,
        pendingThreshold: thresholds.pending,
        degraded: moderationResult.degraded
    });
}
