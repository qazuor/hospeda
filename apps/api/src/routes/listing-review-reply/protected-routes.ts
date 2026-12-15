/**
 * Shared pieces of the owner reply routes of venues and experiences (HOS-2707):
 * the request/response schemas, the rate limit and the handlers, so the two
 * verticals cannot drift apart. The ROUTES themselves are declared per vertical
 * (`venue/protected/reviewReply.ts`, `experience/protected/reviewReply.ts`)
 * because `listingAccess` must name a literal operation and the vertical of the
 * folder it lives in (GUARD:G-R3-C and GUARD:G2). Same contract as the
 * accommodation reply routes (HOS-2199):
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
    type ListingReviewReplyBodySchema,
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
import { enforceUserGate, readEffectiveKeys } from '../../utils/listing-access/user-gate';
import { resolveReviewerDisplayName } from '../../utils/reviewer-display-name';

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

/** The two verticals served by these routes. */
export type ListingReplyRoutesVertical = ReplyRoutesVertical;

/** Request params of the reply routes of a vertical. */
export function replyRequestParams(idParam: 'venueId' | 'experienceId') {
    return {
        [idParam]: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
        reviewId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    };
}

/** Request params of the received-reviews list of a vertical. */
export function receivedRequestParams(idParam: 'venueId' | 'experienceId') {
    return { [idParam]: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) };
}

/** Response of the DELETE route. */
export const DeletedReplySchema = z.object({ deleted: z.literal(true) });

/** Response of the received-reviews list. */
export const ReceivedReviewsResponseSchema = z.object({
    items: z.array(ListingReceivedReviewSchema),
    total: z.number(),
    /** Whether the owner's plan sells `respond_reviews`; the writes enforce it regardless. */
    canRespond: z.boolean()
});

/** The rate limit the reply write routes share. */
export const replyWriteRateLimit = writeReplyRateLimit;

/** Rate limit of the received-reviews list. */
export const RECEIVED_LIST_RATE_LIMIT = { requests: 100, windowMs: 60000 } as const;

/**
 * Builds the handlers of the owner-reply routes of one vertical.
 *
 * @param input.vertical - `venue` or `experience`.
 * @param input.idParam - Name of the listing id path param (`venueId`, `experienceId`).
 * @param input.service - The vertical's reply service.
 * @returns One handler per route: create, edit, remove, received.
 */
export function createListingReplyHandlers(input: {
    readonly vertical: ReplyRoutesVertical;
    readonly idParam: 'venueId' | 'experienceId';
    readonly service: ListingReviewReplyService;
}) {
    const { vertical, idParam, service } = input;

    /**
     * Settles the two steps the error contract puts BEFORE the plan gate: the review
     * must exist, be public and sit on a listing the caller owns (404 otherwise, with
     * a body that does not say which), and only then does the caller's plan have to
     * sell `respond_reviews` (403 ENTITLEMENT_REQUIRED). The route's own listing
     * access runs first and only checks coverage and the listing (EDIT, no
     * capability), so the plan gate cannot answer before this one.
     */
    const answerableThenEntitled = async (
        ctx: Context,
        params: Record<string, unknown>
    ): Promise<void> => {
        const actor = getActorFromContext(ctx);
        const answerable = await service.assertAnswerable({
            listingId: params[idParam] as string,
            reviewId: params.reviewId as string,
            actor
        });
        if (answerable.error) {
            throw new ServiceError(answerable.error.code, answerable.error.message);
        }
        await enforceUserGate({ userId: actor.id, vertical, keys: [RESPOND_REVIEWS_KEY] });
    };

    const create = async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        await answerableThenEntitled(ctx, params);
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
    };

    const edit = async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        await answerableThenEntitled(ctx, params);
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
    };

    const remove = async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const result = await service.deleteReply({
            listingId: params[idParam] as string,
            reviewId: params.reviewId as string,
            actor
        });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        return result.data;
    };

    const received = async (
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
            readEffectiveKeys({ userId: actor.id, vertical, keys: [RESPOND_REVIEWS_KEY] })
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
    };

    return { create, edit, remove, received } as const;
}
