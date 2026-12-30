/**
 * Admin moderate experience review endpoint — T-021.
 *
 * Approves or rejects a single experience review. Delegates the state
 * transition to `ExperienceReviewService.moderateReviewWithOutcome()`, which gates the
 * action on {@link PermissionEnum.EXPERIENCE_MODERATE_REVIEW}.
 *
 * @module routes/experience/reviews/admin/moderate
 * @see SPEC-240 T-021
 */
import {
    ExperienceReviewSchema,
    PermissionEnum,
    ReviewModerateInputSchema,
    VerticalEnum
} from '@repo/schemas';
import { ExperienceReviewService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { notifyListingReviewPublished } from '../../../../lib/listing-review-notifications';
import { setAuditChangedFields } from '../../../../middlewares/admin-mutation-audit';
import { getActorFromContext } from '../../../../utils/actor';
import { apiLogger } from '../../../../utils/logger';
import { createAdminRoute } from '../../../../utils/route-factory';
import { REVIEW_MODERATION_FIELDS } from '../../../moderation/review-audit-fields';

const experienceReviewService = new ExperienceReviewService({ logger: apiLogger });

/**
 * POST /api/v1/admin/experiences/reviews/:id/moderate
 *
 * Applies a moderation decision (`APPROVED` | `REJECTED`) to a single
 * experience review. Sets `moderationState`, `moderatedById`, `moderatedAt`,
 * and optionally `moderationReason` on the persisted row. Also triggers
 * rating recompute on the parent experience listing.
 *
 * Returns the updated review.
 *
 * @throws 400 if `decision` is not `APPROVED` or `REJECTED`.
 * @throws 403 if the actor lacks EXPERIENCE_MODERATE_REVIEW.
 * @throws 404 if the review does not exist.
 * @throws 409 (`error.reason = MODERATION_ALREADY_RESOLVED`) if `expectedState` was sent
 *   and the review is no longer in that state.
 */
export const adminModerateExperienceReviewRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/moderate',
    summary: 'Moderate an experience review (admin)',
    description:
        'Approves or rejects an experience review. Sets moderationState, moderatedById, ' +
        'moderatedAt, and optionally moderationReason. Triggers rating recompute on the listing. ' +
        'Requires EXPERIENCE_MODERATE_REVIEW.',
    tags: ['Experience Reviews', 'Admin'],
    anyOfPermissions: [[PermissionEnum.EXPERIENCE_MODERATE_REVIEW]],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: ReviewModerateInputSchema,
    audit: { effectiveFields: REVIEW_MODERATION_FIELDS },
    responseSchema: ExperienceReviewSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const { decision, reason, expectedState } = ReviewModerateInputSchema.parse(body);

        const result = await experienceReviewService.moderateReviewWithOutcome(
            { id, decision, reason, expectedState },
            actor
        );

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
            vertical: VerticalEnum.EXPERIENCE,
            reviewId: result.data.review.id
        });

        if (result.data.transitioned) setAuditChangedFields(ctx, REVIEW_MODERATION_FIELDS);
        return result.data.review;
    }
});
