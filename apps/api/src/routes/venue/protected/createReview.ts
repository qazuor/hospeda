/**
 * Protected create venue review endpoint (T-044)
 * An authenticated user with review-create permission submits a review for a venue listing.
 *
 * Behavior:
 * - moderationState is resolved by VenueReviewService._beforeCreate() (HOS-3116): APPROVED
 *   unless the content filter holds it as PENDING; a caller-supplied value is ignored.
 * - One review per user per listing is enforced (ALREADY_EXISTS on duplicate).
 * - After creation, the listing's denormalized rating fields are recomputed.
 */

import {
    PermissionEnum,
    ServiceErrorCode,
    VenueReviewCreateInputSchema,
    VenueReviewSchema,
    VerticalEnum
} from '@repo/schemas';
import { assertListingWritable, ServiceError, VenueReviewService } from '@repo/service-core';
import type { Context } from 'hono';
import { notifyListingReviewPublished } from '../../../lib/listing-review-notifications';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import { getActorFromContext } from '../../../utils/actor';
import { enforceUserGate } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createProtectedRoute } from '../../../utils/route-factory';
import type { z } from '../../../utils/zod';

/** Stricter per-user write budget: 30 review submissions per hour. */
const writeReviewRateLimit = createSlidingWindowPerUserRateLimit({
    windowMs: 3_600_000,
    max: 30,
    keyPrefix: 'prot:write:review'
});

/**
 * Protected projection for the review response: omits admin-only moderation
 * decision fields that should not be surfaced to tourists on creation.
 */
const VenueReviewProtectedSchema = VenueReviewSchema.pick({
    id: true,
    venueId: true,
    userId: true,
    title: true,
    content: true,
    rating: true,
    averageRating: true,
    overallRating: true,
    reviewerName: true,
    moderationState: true,
    lifecycleState: true,
    createdAt: true,
    updatedAt: true
});

/**
 * POST /api/v1/protected/venues/:venueId/reviews
 * Create a venue review — Protected endpoint.
 *
 * venueId and userId are supplied by the URL and the authenticated actor
 * respectively — the client MUST NOT echo them in the request body (they are
 * absent from VenueReviewCreateInputSchema... actually venueId IS
 * required there, so we merge it from the path param).
 */
export const protectedCreateVenueReviewRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{venueId}/reviews',
    summary: 'Create venue reviews',
    description:
        'Submits a new review for a venue listing. The review is published at once unless the content filter holds it for moderation.',
    tags: ['Venue', 'Venue Reviews'],
    requiredPermissions: [PermissionEnum.VENUE_REVIEW_CREATE],
    requestParams: {
        venueId: VenueReviewCreateInputSchema.shape.venueId
    },
    requestBody: VenueReviewCreateInputSchema.omit({ venueId: true }),
    responseSchema: VenueReviewProtectedSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const input = {
            ...(body as z.infer<typeof VenueReviewCreateInputSchema>),
            venueId: params.venueId as string
        };

        const service = new VenueReviewService({ logger: apiLogger });
        // After auth, permission and input validation: listing visibility, then entitlement.
        await assertListingWritable({ vertical: 'venue', actor, listingId: input.venueId });
        await enforceUserGate({
            userId: actor.id,
            vertical: VerticalEnum.TOURIST,
            keys: ['write_reviews']
        });
        const result = await service.create(actor, input);

        if (result.error) {
            // A business-rule validation rejection (e.g. DIMENSION_NOT_APPLICABLE)
            // carries client-facing `details` such as `rating.<id>`. Emit them
            // through the standard error envelope; every other code keeps the
            // regular status mapping and detail-hiding path.
            if (
                result.error.code === ServiceErrorCode.VALIDATION_ERROR &&
                result.error.reason === 'DIMENSION_NOT_APPLICABLE' &&
                result.error.details !== undefined
            ) {
                return createErrorResponse(
                    {
                        code: result.error.code,
                        message: result.error.message,
                        details: result.error.details,
                        reason: result.error.reason
                    },
                    ctx,
                    400
                );
            }
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        // Born APPROVED (the content filter did not hold it): the owner hears now (HOS-3116).
        await notifyListingReviewPublished({
            vertical: VerticalEnum.VENUE,
            reviewId: result.data.id
        });

        return result.data;
    },
    options: {
        middlewares: [writeReviewRateLimit]
    }
});
