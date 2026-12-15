/**
 * Owner reply to a venue or experience review (HOS-2707).
 *
 * One factory for both verticals, so they cannot drift apart. Same contract as
 * the accommodation reply routes (HOS-2199):
 *
 * POST   /{listingId}/reviews/{reviewId}/reply
 * PATCH  /{listingId}/reviews/{reviewId}/reply
 * DELETE /{listingId}/reviews/{reviewId}/reply
 * GET    /{listingId}/reviews/received
 *
 * Writing needs `resolveListingAccess` with `EDIT` (a lapsed coverage stops it at
 * step 5) plus the `respond_reviews` capability at step 6. Deleting and reading
 * need no plan (`READ_OWN`): a lapsed owner can still take a reply down and see
 * their reviews. The service then re-derives ownership and answers 404 for
 * anything that is not the caller's.
 */
import {
    ListingReceivedReviewSchema,
    ListingReceivedReviewsQuerySchema,
    type ListingReviewReply,
    ListingReviewReplyBodySchema,
    type ListingReviewReplyOwner,
    ListingReviewReplyOwnerSchema,
    type VerticalEnum
} from '@repo/schemas';
import type { ListingReviewReplyService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { createSlidingWindowPerUserRateLimit } from '../../middlewares/rate-limit';
import { getActorFromContext } from '../../utils/actor';
import { readEffectiveKeys } from '../../utils/listing-access/user-gate';
import { resolveReviewerDisplayName } from '../../utils/reviewer-display-name';
import { createProtectedRoute } from '../../utils/route-factory';

/** Entitlement that sells the right to answer reviews. */
const RESPOND_REVIEWS_KEY = 'respond_reviews';

/** 60 reply writes per hour per user: an owner answers, they do not bulk-post. */
const writeReplyRateLimit = createSlidingWindowPerUserRateLimit({
    windowMs: 3_600_000,
    max: 60,
    keyPrefix: 'prot:write:listing-review-reply'
});

/** The two verticals served by these routes. */
export type ReplyRoutesVertical = typeof VerticalEnum.VENUE | typeof VerticalEnum.EXPERIENCE;

/** Projects the stored reply to what its author sees (the schema drops everything else). */
function toOwnerReply(reply: ListingReviewReply): ListingReviewReplyOwner {
    return ListingReviewReplyOwnerSchema.parse({ ...reply, editedAt: reply.editedAt ?? null });
}

/**
 * Builds the four owner-reply routes of one vertical.
 *
 * @param input.vertical - `venue` or `experience`.
 * @param input.idParam - Name of the listing id path param (`venueId`, `experienceId`).
 * @param input.service - The vertical's reply service.
 * @param input.tag - OpenAPI tag of the vertical.
 * @returns The create, edit, delete and received-list routes.
 */
export function createListingReviewReplyRoutes(input: {
    readonly vertical: ReplyRoutesVertical;
    readonly idParam: 'venueId' | 'experienceId';
    readonly service: ListingReviewReplyService;
    readonly tag: string;
}) {
    const { vertical, idParam, service, tag } = input;
    const idSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });
    const requestParams = {
        [idParam]: idSchema,
        reviewId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    };
    const replyPath = `/{${idParam}}/reviews/{reviewId}/reply`;
    const writeAccess = {
        vertical,
        operation: 'EDIT',
        idParam,
        capabilities: [RESPOND_REVIEWS_KEY]
    } as const;

    const create = createProtectedRoute({
        method: 'post',
        path: replyPath,
        summary: `Reply to a review of an own ${vertical}`,
        description:
            'Publishes the owner reply at once; the automatic content filter may hold it as PENDING. One live reply per review. Requires the respond_reviews entitlement.',
        tags: [tag],
        protectedTag: false,
        listingAccess: writeAccess,
        requestParams,
        requestBody: ListingReviewReplyBodySchema,
        responseSchema: ListingReviewReplyOwnerSchema,
        handler: async (ctx: Context, params, body) => {
            const actor = getActorFromContext(ctx);
            const { content } = body as z.infer<typeof ListingReviewReplyBodySchema>;
            const result = await service.respond({
                listingId: params[idParam] as string,
                reviewId: params.reviewId as string,
                content,
                actor
            });
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            return toOwnerReply(result.data.reply);
        },
        options: { middlewares: [writeReplyRateLimit] }
    });

    const edit = createProtectedRoute({
        method: 'patch',
        path: replyPath,
        summary: `Edit the reply to a review of an own ${vertical}`,
        description:
            'Rewrites the live reply, marks it as edited and passes it through the content filter again. Requires the respond_reviews entitlement.',
        tags: [tag],
        protectedTag: false,
        listingAccess: writeAccess,
        requestParams,
        requestBody: ListingReviewReplyBodySchema,
        responseSchema: ListingReviewReplyOwnerSchema,
        handler: async (ctx: Context, params, body) => {
            const actor = getActorFromContext(ctx);
            const { content } = body as z.infer<typeof ListingReviewReplyBodySchema>;
            const result = await service.editReply({
                listingId: params[idParam] as string,
                reviewId: params.reviewId as string,
                content,
                actor
            });
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            return toOwnerReply(result.data.reply);
        },
        options: { middlewares: [writeReplyRateLimit] }
    });

    const remove = createProtectedRoute({
        method: 'delete',
        path: replyPath,
        summary: `Delete the reply to a review of an own ${vertical}`,
        description:
            'Soft-deletes the live reply. The owner can answer the review again afterwards. Needs no plan entitlement.',
        tags: [tag],
        protectedTag: false,
        listingAccess: { vertical, operation: 'READ_OWN', idParam },
        requestParams,
        responseSchema: z.object({ deleted: z.literal(true) }),
        handler: async (ctx: Context, params) => {
            const actor = getActorFromContext(ctx);
            const result = await service.deleteReply({
                listingId: params[idParam] as string,
                reviewId: params.reviewId as string,
                actor
            });
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            return result.data;
        },
        options: { middlewares: [writeReplyRateLimit] }
    });

    const received = createProtectedRoute({
        method: 'get',
        path: `/{${idParam}}/reviews/received`,
        summary: `List the reviews received on an own ${vertical}`,
        description:
            'Paginated publicly visible reviews of one listing the caller owns, each with its live reply in any moderation state. Filter with unanswered=true. Needs no plan entitlement: canRespond tells whether the plan sells respond_reviews.',
        tags: [tag],
        protectedTag: false,
        listingAccess: { vertical, operation: 'READ_OWN', idParam },
        requestParams: { [idParam]: idSchema },
        requestQuery: ListingReceivedReviewsQuerySchema.shape,
        responseSchema: z.object({
            items: z.array(ListingReceivedReviewSchema),
            total: z.number(),
            /** Whether the owner's plan sells `respond_reviews`; the writes enforce it regardless. */
            canRespond: z.boolean()
        }),
        handler: async (
            ctx: Context,
            params: Record<string, unknown>,
            _body: Record<string, unknown>,
            query?: Record<string, unknown>
        ) => {
            const actor = getActorFromContext(ctx);
            const parsed = ListingReceivedReviewsQuerySchema.parse(query ?? {});
            const [result, keys] = await Promise.all([
                service.listReceived({
                    listingId: params[idParam] as string,
                    actor,
                    page: parsed.page,
                    pageSize: parsed.pageSize,
                    unanswered: parsed.unanswered
                }),
                readEffectiveKeys({
                    userId: actor.id,
                    vertical,
                    keys: [RESPOND_REVIEWS_KEY]
                })
            ]);
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            return {
                items: result.data.items.map((row) => ({
                    id: row.id,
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
        options: { customRateLimit: { requests: 100, windowMs: 60000 } }
    });

    return { create, edit, remove, received } as const;
}
