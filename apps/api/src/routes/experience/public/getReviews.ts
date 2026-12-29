/**
 * Public experience reviews list endpoint (T-019)
 * Returns a paginated list of APPROVED reviews for a specific experience listing.
 *
 * ExperienceReviewService.listByExperience() force-filters lifecycleState=ACTIVE AND
 * moderationState=APPROVED so that PENDING / REJECTED reviews never surface here
 * (mirrors the SPEC-166 accommodation review pattern).
 */
import {
    ExperienceReviewSchema,
    ListingReviewReplyPublicSchema,
    PublicReviewAuthorSchema
} from '@repo/schemas';
import {
    ExperienceReviewReplyService,
    ExperienceReviewService,
    ServiceError
} from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { getPaginationResponse } from '../../../utils/pagination';
import { fetchPublicReviewAuthors } from '../../../utils/public-review-authors';
import { createPublicListRoute } from '../../../utils/route-factory';

const reviewService = new ExperienceReviewService({ logger: apiLogger });
const replyService = new ExperienceReviewReplyService({ logger: apiLogger });

/**
 * Safe public review projection — strips admin-only and moderation fields
 * before the response leaves the public tier.
 */
const ExperienceReviewPublicSchema = ExperienceReviewSchema.pick({
    id: true,
    experienceId: true,
    userId: true,
    title: true,
    content: true,
    rating: true,
    averageRating: true,
    overallRating: true,
    reviewerName: true,
    createdAt: true,
    updatedAt: true
}).extend({
    /** The owner's live reply, only when publicly visible (APPROVED) (HOS-2707). */
    reply: ListingReviewReplyPublicSchema.nullish(),
    /** Public name and avatar of the author (same rule as accommodation reviews). */
    user: PublicReviewAuthorSchema.nullish()
});

/**
 * GET /api/v1/public/experiences/:experienceId/reviews
 * List APPROVED experience reviews — Public endpoint.
 *
 * Uses ExperienceReviewService.listByExperience() which force-filters to
 * ACTIVE + APPROVED reviews only. At most 100 reviews per call (service cap).
 */
export const publicListExperienceReviewsRoute = createPublicListRoute({
    method: 'get',
    path: '/{experienceId}/reviews',
    summary: 'List experience reviews',
    description: 'Returns a paginated list of approved reviews for a specific experience listing',
    tags: ['Experience', 'Experience Reviews'],
    requestParams: {
        experienceId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: ExperienceReviewPublicSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, _body, query) => {
        const actor = getActorFromContext(ctx);
        const result = await reviewService.listByExperience(params.experienceId as string, actor);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const reviews = result.data?.reviews || [];
        const total = result.data?.total || 0;

        // Parse page/pageSize from query for pagination metadata only.
        // listByExperience() uses a fixed cap of 100; no server-side pagination.
        const page = Number((query as Record<string, unknown>)?.page ?? 1);
        const pageSize = Math.min(Number((query as Record<string, unknown>)?.pageSize ?? 20), 100);

        // HOS-2707: the owner's live reply, only when publicly visible (APPROVED).
        const repliesByReviewId = await replyService.getPublicRepliesByReviewIds({
            reviewIds: reviews.map((review) => review.id)
        });
        const authors = await fetchPublicReviewAuthors({
            userIds: reviews.map((review) => review.userId)
        });
        const items = reviews.map((review) => ({
            ...review,
            reply: repliesByReviewId.get(review.id) ?? null,
            user: authors.get(review.userId ?? '') ?? { name: null, image: null }
        }));

        return {
            items,
            pagination: getPaginationResponse(total, { page, pageSize })
        };
    },
    options: {
        customRateLimit: { requests: 200, windowMs: 60000 }
    }
});
