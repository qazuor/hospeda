/**
 * Admin moderate venue review endpoint — T-046.
 *
 * Approves or rejects a single venue review. Delegates the state
 * transition to `VenueReviewService.moderateReviewWithOutcome()`, which gates the
 * action on {@link PermissionEnum.VENUE_MODERATE_REVIEW}.
 *
 * @module routes/venue/reviews/admin/moderate
 * @see SPEC-239 T-046
 */
import {
    PermissionEnum,
    ReviewModerateInputSchema,
    VenueReviewSchema,
    VerticalEnum
} from '@repo/schemas';
import { ServiceError, VenueReviewService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { notifyListingReviewPublished } from '../../../../lib/listing-review-notifications';
import { setAuditChangedFields } from '../../../../middlewares/admin-mutation-audit';
import { getActorFromContext } from '../../../../utils/actor';
import { apiLogger } from '../../../../utils/logger';
import { createAdminRoute } from '../../../../utils/route-factory';
import { REVIEW_MODERATION_FIELDS } from '../../../moderation/review-audit-fields';

const venueReviewService = new VenueReviewService({ logger: apiLogger });

/**
 * POST /api/v1/admin/venues/reviews/:id/moderate
 *
 * Applies a moderation decision (`APPROVED` | `REJECTED`) to a single
 * venue review. Sets `moderationState`, `moderatedById`, `moderatedAt`,
 * and optionally `moderationReason` on the persisted row. Also triggers
 * rating recompute on the parent venue listing.
 *
 * Returns the updated review.
 *
 * @throws 400 if `decision` is not `APPROVED` or `REJECTED`.
 * @throws 403 if the actor lacks VENUE_MODERATE_REVIEW.
 * @throws 404 if the review does not exist.
 * @throws 409 (`error.reason = MODERATION_ALREADY_RESOLVED`) if `expectedState` was sent
 *   and the review is no longer in that state.
 */
export const adminModerateVenueReviewRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/moderate',
    summary: 'Moderate a venue reviews (admin)',
    description:
        'Approves or rejects a venue reviews. Sets moderationState, moderatedById, ' +
        'moderatedAt, and optionally moderationReason. Triggers rating recompute on the listing. ' +
        'Requires VENUE_MODERATE_REVIEW.',
    tags: ['Venue Reviews', 'Admin'],
    anyOfPermissions: [[PermissionEnum.VENUE_MODERATE_REVIEW]],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: ReviewModerateInputSchema,
    audit: { effectiveFields: REVIEW_MODERATION_FIELDS },
    responseSchema: VenueReviewSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const { decision, reason, expectedState } = ReviewModerateInputSchema.parse(body);

        const result = await venueReviewService.moderateReviewWithOutcome(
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
            vertical: VerticalEnum.VENUE,
            reviewId: result.data.review.id
        });

        if (result.data.transitioned) setAuditChangedFields(ctx, REVIEW_MODERATION_FIELDS);
        return result.data.review;
    }
});
