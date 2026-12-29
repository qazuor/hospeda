import { z } from 'zod';
import { ModerationStatusEnum, ModerationStatusEnumSchema } from '../enums/index.js';

/**
 * `error.reason` of the 409 a moderation route answers when the item no longer is in
 * the state the caller saw (`expectedState`): someone else already resolved it
 * (HOS-4141). `error.details.currentState` carries the state it is in now.
 */
export const MODERATION_ALREADY_RESOLVED_REASON = 'MODERATION_ALREADY_RESOLVED' as const;

/**
 * Input schema for review moderation actions (approve / reject).
 *
 * Shared by the review and review-reply moderation routes of every entity.
 *
 * `decision` must be `APPROVED` or `REJECTED` (`PENDING` is the initial state
 * set by the service and cannot be chosen as a moderation outcome).
 * `reason` is optional to approve and required to reject (HOS-4138): a blank one
 * counts as missing. That rule is a refinement, so this schema cannot be extended.
 */
export const ReviewModerateInputSchema = z
    .object({
        /** Moderation decision: APPROVED or REJECTED. */
        decision: z.enum(
            [ModerationStatusEnum.APPROVED, ModerationStatusEnum.REJECTED] as [
                ModerationStatusEnum.APPROVED,
                ModerationStatusEnum.REJECTED
            ],
            { error: () => ({ message: 'zodError.review.moderate.decision.invalid' }) }
        ),
        /** Free-text reason for the decision, trimmed. Required to reject. */
        reason: z.string().trim().max(1000).optional(),
        /**
         * The state the caller saw when it decided (HOS-4141). On the review routes, a
         * review that is no longer in this state answers 409 `MODERATION_ALREADY_RESOLVED`
         * and nothing is written. Without it the decision applies over whatever state the
         * review is in. The reply routes ignore it.
         */
        expectedState: ModerationStatusEnumSchema.optional()
    })
    .superRefine(({ decision, reason }, ctx) => {
        if (decision === ModerationStatusEnum.REJECTED && !reason) {
            ctx.addIssue({
                code: 'custom',
                path: ['reason'],
                message: 'zodError.review.moderate.reason.requiredOnReject'
            });
        }
    });

export type ReviewModerateInput = z.infer<typeof ReviewModerateInputSchema>;

/**
 * Response schema for review moderation endpoints.
 *
 * Returns a structured pending count broken down by review type:
 * - `accommodationReviews`: count from accommodation_reviews table
 * - `destinationReviews`: count from destination_reviews table
 *
 * Used by `GET /api/v1/admin/reviews/pending-count`.
 */
export const ReviewPendingCountSchema = z.object({
    count: z.number().int().min(0),
    byType: z.object({
        accommodationReviews: z.number().int().min(0),
        destinationReviews: z.number().int().min(0)
    })
});
export type ReviewPendingCount = z.infer<typeof ReviewPendingCountSchema>;

/**
 * Base moderation fields
 */
export const BaseModerationFields = {
    moderationState: ModerationStatusEnumSchema.default(ModerationStatusEnum.PENDING)
} as const;

/**
 * Moderation Schema - Complete moderation information
 * Can be used as a standalone schema when needed
 */
export const ModerationSchema = z.object({
    ...BaseModerationFields
});
export type Moderation = z.infer<typeof ModerationSchema>;

/**
 * Response schema for `GET /api/v1/admin/moderation/pending-count`.
 *
 * Returns the count of content items in PENDING moderation state across
 * the content entities that are moderated: destinations, posts and events. Accommodations
 * are not part of it: they have no moderation state (HOS-4157).
 *
 * - `byEntity`: per-entity breakdown of PENDING items.
 * - `total`: sum of the three entity counts.
 */
export const ModerationPendingCountSchema = z.object({
    total: z.number().int().min(0),
    byEntity: z.object({
        destinations: z.number().int().min(0),
        posts: z.number().int().min(0),
        events: z.number().int().min(0)
    })
});
export type ModerationPendingCount = z.infer<typeof ModerationPendingCountSchema>;
