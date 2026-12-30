/**
 * Admin moderate accommodation review endpoint — SPEC-166 T-020.
 *
 * Approves or rejects a single accommodation review. Delegates the state
 * transition to `AccommodationReviewService.moderateReviewWithOutcome()`, which gates the
 * action on {@link PermissionEnum.ACCOMMODATION_REVIEW_MODERATE}.
 *
 * @module routes/accommodation/reviews/admin/moderate
 * @see SPEC-166 T-020
 */
import {
    AccommodationReviewAdminSchema,
    AccommodationReviewIdSchema,
    PermissionEnum,
    ReviewModerateInputSchema,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationReviewService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { notifyListingReviewPublished } from '../../../../lib/listing-review-notifications';
import { setAuditChangedFields } from '../../../../middlewares/admin-mutation-audit';
import { getActorFromContext } from '../../../../utils/actor';
import { apiLogger } from '../../../../utils/logger';
import { createAdminRoute } from '../../../../utils/route-factory';
import {
    REVIEW_MODERATION_FIELDS,
    REVIEW_REDECISION_FIELDS
} from '../../../moderation/review-audit-fields';

const accommodationReviewService = new AccommodationReviewService({ logger: apiLogger });

/**
 * POST /api/v1/admin/accommodation-reviews/:id/moderate
 *
 * Applies the moderation decision (`APPROVED` | `REJECTED`) to a single
 * accommodation review. Sets `moderationState`, `moderatedById`,
 * `moderatedAt`, and optionally `moderationReason` on the persisted row.
 *
 * Returns the updated review in its full admin representation.
 *
 * @throws 400 if `decision` is not `APPROVED` or `REJECTED`.
 * @throws 403 if the actor lacks `ACCOMMODATION_REVIEW_MODERATE`.
 * @throws 404 if the review does not exist.
 * @throws 409 (`error.reason = MODERATION_ALREADY_RESOLVED`) if `expectedState` was sent
 *   and the review is no longer in that state.
 */
export const adminModerateAccommodationReviewRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/moderate',
    summary: 'Moderate an accommodation review (admin)',
    description:
        'Approves or rejects an accommodation review. Sets moderationState, moderatedById, ' +
        'moderatedAt, and optionally moderationReason. Requires ACCOMMODATION_REVIEW_MODERATE.',
    tags: ['Accommodation Reviews', 'Admin'],
    requiredPermissions: [PermissionEnum.ACCOMMODATION_REVIEW_MODERATE],
    requestParams: {
        id: AccommodationReviewIdSchema
    },
    requestBody: ReviewModerateInputSchema,
    audit: { effectiveFields: REVIEW_MODERATION_FIELDS },
    responseSchema: AccommodationReviewAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const { decision, reason, expectedState } = ReviewModerateInputSchema.parse(body);

        const result = await accommodationReviewService.moderateReviewWithOutcome({
            id,
            decision,
            reason,
            expectedState,
            actor
        });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        // Notifies only if this approval makes the review public for the first time.
        await notifyListingReviewPublished({
            vertical: VerticalEnum.ACCOMMODATION,
            reviewId: result.data.review.id
        });

        setAuditChangedFields(
            ctx,
            result.data.transitioned ? REVIEW_MODERATION_FIELDS : REVIEW_REDECISION_FIELDS
        );
        return result.data.review;
    }
});
