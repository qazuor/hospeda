/**
 * Public accommodation reviews list endpoint
 * Returns paginated list of reviews for a specific accommodation.
 * Each review includes `user: { name, image }` from the users table.
 */
import {
    AccommodationIdSchema,
    AccommodationReviewPublicSchema,
    AccommodationReviewsByAccommodationHttpSchema,
    PublicReviewAuthorSchema
} from '@repo/schemas';
import {
    AccommodationReviewReplyService,
    AccommodationReviewService,
    ServiceError
} from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../../utils/actor';
import { apiLogger } from '../../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../../utils/pagination';
import { fetchPublicReviewAuthors } from '../../../../utils/public-review-authors';
import { createPublicListRoute } from '../../../../utils/route-factory';

/**
 * Response shape for this endpoint: review fields + a deliberately-narrower
 * user projection (name + image) so we can batch-enrich without exposing the
 * full UserPublicSchema. The route-factory strips the response against this
 * schema at runtime (SPEC-087), so it MUST match what the handler returns.
 */
const PublicReviewWithUserSchema = AccommodationReviewPublicSchema.omit({
    user: true,
    accommodation: true
}).extend({
    user: PublicReviewAuthorSchema
});

/**
 * GET /api/v1/public/accommodations/:accommodationId/reviews
 * List accommodation reviews - Public endpoint
 */
export const publicListAccommodationReviewsRoute = createPublicListRoute({
    method: 'get',
    path: '/{accommodationId}/reviews',
    summary: 'List accommodation reviews',
    description: 'Returns a paginated list of reviews for a specific accommodation',
    tags: ['Accommodation Reviews'],
    requestParams: {
        accommodationId: AccommodationIdSchema
    },
    requestQuery: AccommodationReviewsByAccommodationHttpSchema.shape,
    responseSchema: PublicReviewWithUserSchema,
    handler: async (ctx: Context, params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { page, pageSize } = extractPaginationParams(query || {});
        const service = new AccommodationReviewService({ logger: apiLogger });
        const result = await service.listByAccommodation(actor, {
            accommodationId: params.accommodationId as string,
            page,
            pageSize,
            sortBy: 'createdAt' as const,
            sortOrder: 'desc' as const
        });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);

        const reviews = result.data.accommodationReviews || [];

        // Batch-fetch the public author of every review
        const userMap = await fetchPublicReviewAuthors({
            userIds: reviews.map((r) => (r as Record<string, unknown>).userId as string | undefined)
        });

        // AC-005: strip admin-only fields (lifecycleState, audit fields, adminInfo)
        // before the response leaves the public tier. The route factory now
        // strips the final payload against `PublicReviewWithUserSchema` at
        // runtime (SPEC-087), which already matches the deliberately-narrow
        // user projection used here.
        const ReviewWithoutRelations = AccommodationReviewPublicSchema.omit({
            user: true,
            accommodation: true
        });

        // HOS-2199: the host's live reply, only when publicly visible (APPROVED).
        const replyService = new AccommodationReviewReplyService({ logger: apiLogger });
        const repliesByReviewId = await replyService.getPublicRepliesByReviewIds({
            reviewIds: reviews.map((r) => (r as { id: string }).id)
        });

        const itemsWithUser = reviews.map((review) => {
            const userId = (review as Record<string, unknown>).userId as string | undefined;
            const userInfo = userId ? userMap.get(userId) : undefined;
            const stripped = ReviewWithoutRelations.parse(review);
            return {
                ...stripped,
                reply: repliesByReviewId.get(stripped.id) ?? null,
                user: userInfo ?? { name: null, image: null }
            };
        });

        return {
            items: itemsWithUser,
            pagination: getPaginationResponse(result.data.total || 0, { page, pageSize })
        };
    },
    options: {
        customRateLimit: { requests: 200, windowMs: 60000 }
    }
});
