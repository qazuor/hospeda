/**
 * Admin moderate destination review endpoint — SPEC-166 T-020.
 *
 * Approves or rejects a single destination review. Delegates the state
 * transition to `DestinationReviewService.moderateReviewWithOutcome()`, which gates the
 * action on {@link PermissionEnum.DESTINATION_REVIEW_MODERATE}.
 *
 * @module routes/destination/reviews/admin/moderate
 * @see SPEC-166 T-020
 */
import {
    DestinationReviewAdminSchema,
    DestinationReviewIdSchema,
    PermissionEnum,
    ReviewModerateInputSchema
} from '@repo/schemas';
import { DestinationReviewService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { setAuditChangedFields } from '../../../../middlewares/admin-mutation-audit';
import { getActorFromContext } from '../../../../utils/actor';
import { apiLogger } from '../../../../utils/logger';
import { createAdminRoute } from '../../../../utils/route-factory';
import {
    REVIEW_MODERATION_FIELDS,
    REVIEW_REDECISION_FIELDS
} from '../../../moderation/review-audit-fields';

const destinationReviewService = new DestinationReviewService({ logger: apiLogger });

/**
 * POST /api/v1/admin/destination-reviews/:id/moderate
 *
 * Applies the moderation decision (`APPROVED` | `REJECTED`) to a single
 * destination review. Sets `moderationState`, `moderatedById`,
 * `moderatedAt`, and optionally `moderationReason` on the persisted row.
 *
 * Returns the updated review in its full admin representation.
 *
 * @throws 400 if `decision` is not `APPROVED` or `REJECTED`.
 * @throws 403 if the actor lacks `DESTINATION_REVIEW_MODERATE`.
 * @throws 404 if the review does not exist.
 * @throws 409 (`error.reason = MODERATION_ALREADY_RESOLVED`) if `expectedState` was sent
 *   and the review is no longer in that state.
 */
export const adminModerateDestinationReviewRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/moderate',
    summary: 'Moderate a destination review (admin)',
    description:
        'Approves or rejects a destination review. Sets moderationState, moderatedById, ' +
        'moderatedAt, and optionally moderationReason. Requires DESTINATION_REVIEW_MODERATE.',
    tags: ['Destination Reviews', 'Admin'],
    requiredPermissions: [PermissionEnum.DESTINATION_REVIEW_MODERATE],
    requestParams: {
        id: DestinationReviewIdSchema
    },
    requestBody: ReviewModerateInputSchema,
    audit: { effectiveFields: REVIEW_MODERATION_FIELDS },
    responseSchema: DestinationReviewAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const { decision, reason, expectedState } = ReviewModerateInputSchema.parse(body);

        const result = await destinationReviewService.moderateReviewWithOutcome({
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

        setAuditChangedFields(
            ctx,
            result.data.transitioned ? REVIEW_MODERATION_FIELDS : REVIEW_REDECISION_FIELDS
        );
        return result.data.review;
    }
});
