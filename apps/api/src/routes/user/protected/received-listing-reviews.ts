/**
 * Reviews received on ALL of the authenticated owner's venues or experiences
 * (HOS-3050). Feeds the account-wide «Reseñas recibidas» page of each vertical,
 * where the owner answers them through the per-listing reply routes (HOS-2707).
 * Accommodation's equivalent is `received-reviews.ts` (HOS-2199).
 *
 * Ownership is part of the query (`owner_id = actor.id`): there is no listing id to
 * look up, so a foreign review cannot appear and an owner with no listing of the
 * vertical gets an empty page, not an error.
 *
 * @route GET /api/v1/protected/users/me/received-listing-reviews?vertical=venue|experience
 */
import {
    ListingOwnerReceivedReviewSchema,
    ListingOwnerReceivedReviewsQuerySchema,
    VerticalEnum
} from '@repo/schemas';
import {
    ExperienceReviewReplyService,
    ServiceError,
    VenueReviewReplyService
} from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { readEffectiveKeys } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { resolveReviewerDisplayName } from '../../../utils/reviewer-display-name';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Entitlement that sells the right to answer reviews. */
const RESPOND_REVIEWS_KEY = 'respond_reviews';

const SERVICES = {
    venue: {
        vertical: VerticalEnum.VENUE,
        service: new VenueReviewReplyService({ logger: apiLogger })
    },
    experience: {
        vertical: VerticalEnum.EXPERIENCE,
        service: new ExperienceReviewReplyService({ logger: apiLogger })
    }
} as const;

const ReceivedListingReviewsResponseSchema = z.object({
    items: z.array(ListingOwnerReceivedReviewSchema),
    total: z.number(),
    /**
     * Whether the owner's plan sells `respond_reviews`. The page hides the reply
     * button behind an upsell when false; the write routes enforce it regardless.
     */
    canRespond: z.boolean()
});

/**
 * `GET /api/v1/protected/users/me/received-listing-reviews`: one page of the reviews
 * received on ALL the caller's venues or experiences (`vertical` query), each with the
 * listing it is on and its live reply, plus `canRespond` from the plan's
 * `respond_reviews`. The owner is the session user; a caller with no listing of the
 * vertical gets an empty page.
 */
export const userReceivedListingReviewsRoute = createProtectedRoute({
    method: 'get',
    path: '/me/received-listing-reviews',
    summary: 'List reviews received on own venues or experiences',
    description:
        'Paginated reviews (publicly visible ones) on the venues or experiences the caller owns, each with the listing it is on and its live reply. Filter with unanswered=true.',
    tags: ['Users', 'Reviews'],
    requestQuery: ListingOwnerReceivedReviewsQuerySchema.shape,
    responseSchema: ReceivedListingReviewsResponseSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        _body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const parsed = ListingOwnerReceivedReviewsQuerySchema.parse(query ?? {});
        const { vertical, service } = SERVICES[parsed.vertical];
        const [result, keys] = await Promise.all([
            service.listReceivedByOwner({
                actor,
                page: parsed.page,
                pageSize: parsed.pageSize,
                unanswered: parsed.unanswered
            }),
            readEffectiveKeys({ userId: actor.id, vertical, keys: [RESPOND_REVIEWS_KEY] })
        ]);
        if (result.error) throw new ServiceError(result.error.code, result.error.message);

        return {
            items: result.data.items.map((row) => ({
                id: row.id,
                listingId: row.listingId,
                listingName: row.listingName,
                listingSlug: row.listingSlug,
                title: row.title,
                content: row.content,
                averageRating: row.averageRating,
                createdAt: row.createdAt,
                reviewerName: resolveReviewerDisplayName({
                    reviewer: {
                        displayName: row.reviewerDisplayName,
                        firstName: row.reviewerFirstName,
                        lastName: row.reviewerLastName
                    }
                }),
                reply:
                    row.replyId &&
                    row.replyContent &&
                    row.replyModerationState &&
                    row.replyCreatedAt
                        ? {
                              id: row.replyId,
                              reviewId: row.id,
                              content: row.replyContent,
                              moderationState: row.replyModerationState,
                              createdAt: row.replyCreatedAt,
                              editedAt: row.replyEditedAt
                          }
                        : null
            })),
            total: result.data.total,
            canRespond: keys[RESPOND_REVIEWS_KEY] === true
        };
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});
