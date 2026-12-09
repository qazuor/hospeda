/**
 * @file accommodationReviewReply.shared.ts
 * @description Constants, input schemas and helpers of
 * `AccommodationReviewReplyService` (HOS-2199, HOS-2926), kept apart so the
 * service file stays focused on its methods.
 */

import { moderateText } from '@repo/content-moderation';
import type { AccommodationReview } from '@repo/schemas';
import {
    AccommodationReviewReplyContentSchema,
    ModerationStatusEnum,
    OwnerReceivedReviewsQuerySchema
} from '@repo/schemas';
import { z } from 'zod';
import { getThresholdForContext } from '../contentModeration/get-threshold-for-context';
import { resolveInitialModerationState } from '../moderation/review-moderation.helpers';

/** What `AccommodationReviewReplyService.prepareReply` answers. */
export interface PreparedReviewReply {
    /** Public name of the accommodation the review is on. */
    readonly accommodationName: string;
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

/** The one message every refusal on the host path carries, so none can be told apart. */
export const REVIEW_NOT_FOUND_MESSAGE = 'Review not found';

/** PostgreSQL SQLSTATE of a unique violation. */
export const UNIQUE_VIOLATION = '23505';

/** A uuid, with the shared invalid-uuid message. */
const uuidSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/** Input of `respond` and `editReply`. */
export const writeReplyInputSchema = z.object({
    accommodationId: uuidSchema,
    reviewId: uuidSchema,
    content: AccommodationReviewReplyContentSchema
});
/** Input of `prepareReply` and `deleteReply`. */
export const reviewIdInputSchema = z.object({ accommodationId: uuidSchema, reviewId: uuidSchema });
/** Input of `moderateReply`. */
export const moderateReplyInputSchema = z.object({
    id: uuidSchema,
    decision: z.enum([ModerationStatusEnum.APPROVED, ModerationStatusEnum.REJECTED]),
    reason: z.string().max(1000).optional()
});
/** Input of `listReceived`. */
export const receivedInputSchema = OwnerReceivedReviewsQuerySchema;

/** Whether a thrown value is a PostgreSQL unique violation, however deep its `cause`. */
export function isUniqueViolation(error: unknown): boolean {
    let current: unknown = error;
    for (let depth = 0; depth < 4 && current; depth++) {
        if (
            typeof current === 'object' &&
            (current as { code?: unknown }).code === UNIQUE_VIOLATION
        ) {
            return true;
        }
        current = (current as { cause?: unknown }).cause;
    }
    return false;
}

/**
 * Projects a review row to the preview data `prepareReply` answers.
 *
 * @param review - The answerable review
 * @returns The review fields the preview frames
 */
export function toPreparedReview(review: AccommodationReview): PreparedReviewReply['review'] {
    return {
        id: review.id,
        reviewerId: review.userId ?? null,
        title: review.title ?? null,
        content: review.content ?? null,
        averageRating: Number(review.averageRating),
        createdAt: new Date(review.createdAt)
    };
}

/**
 * The state a host reply written now is born in: APPROVED unless the content
 * filter flags it (or the moderation engine is degraded), HOS-2199.
 *
 * @param content - The reply text
 * @returns The initial moderation state
 */
export async function resolveReplyModerationState(content: string): Promise<ModerationStatusEnum> {
    const [moderationResult, thresholds] = await Promise.all([
        moderateText({ text: content, context: 'review' }),
        getThresholdForContext({ context: 'review' })
    ]);
    return resolveInitialModerationState({
        entityType: 'accommodationReply',
        verificationLevel: 'none',
        moderationScore: moderationResult.score,
        pendingThreshold: thresholds.pending,
        degraded: moderationResult.degraded
    });
}
