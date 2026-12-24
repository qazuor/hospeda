/**
 * Protected create experience review endpoint (T-020)
 * An authenticated user with review-create permission (EXPERIENCE_REVIEW_CREATE, HOS-3133)
 * submits a review for an experience listing.
 *
 * Behavior:
 * - moderationState is resolved by ExperienceReviewService._beforeCreate() (HOS-3116): APPROVED
 *   unless the content filter holds it as PENDING; a caller-supplied value is ignored.
 * - One review per user per listing is enforced (ALREADY_EXISTS on duplicate).
 * - After creation, the listing's denormalized rating fields are recomputed.
 */

import {
    ExperienceReviewCreateInputSchema,
    ExperienceReviewSchema,
    PermissionEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { assertListingWritable, ExperienceReviewService, ServiceError } from '@repo/service-core';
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
const ExperienceReviewProtectedSchema = ExperienceReviewSchema.pick({
    id: true,
    experienceId: true,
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
 * POST /api/v1/protected/experiences/:experienceId/reviews
 * Create an experience review — Protected endpoint.
 *
 * experienceId and userId are supplied by the URL and the authenticated actor
 * respectively — the client MUST NOT echo them in the request body (they are
 * absent from ExperienceReviewCreateInputSchema... actually experienceId IS
 * required there, so we merge it from the path param).
 */
export const protectedCreateExperienceReviewRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{experienceId}/reviews',
    summary: 'Create experience review',
    description:
        'Submits a new review for an experience listing. The review is published at once unless the content filter holds it for moderation.',
    tags: ['Experience', 'Experience Reviews'],
    requiredPermissions: [PermissionEnum.EXPERIENCE_REVIEW_CREATE],
    requestParams: {
        experienceId: ExperienceReviewCreateInputSchema.shape.experienceId
    },
    requestBody: ExperienceReviewCreateInputSchema.omit({ experienceId: true }),
    responseSchema: ExperienceReviewProtectedSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const input = {
            ...(body as z.infer<typeof ExperienceReviewCreateInputSchema>),
            experienceId: params.experienceId as string
        };

        const service = new ExperienceReviewService({ logger: apiLogger });
        // After auth, permission and input validation: listing visibility, then entitlement.
        await assertListingWritable({
            vertical: 'experience',
            actor,
            listingId: input.experienceId
        });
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
            vertical: VerticalEnum.EXPERIENCE,
            reviewId: result.data.id
        });

        return result.data;
    },
    options: {
        middlewares: [writeReviewRateLimit]
    }
});
