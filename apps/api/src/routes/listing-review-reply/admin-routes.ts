/**
 * Admin moderation of owner replies to venue and experience reviews (HOS-2707).
 *
 * GET  /replies               the moderation queue (live replies, newest first)
 * POST /replies/{id}/moderate approve or hide one reply
 *
 * One factory for both verticals. Each is gated on the vertical's own
 * review-moderate permission, never on a role.
 */
import {
    ListingReviewReplyAdminItemSchema,
    type ListingReviewReplyAdminListQuery,
    ListingReviewReplyAdminListQuerySchema,
    ListingReviewReplySchema,
    type PermissionEnum,
    ReviewModerateInputSchema
} from '@repo/schemas';
import type { ListingReviewReplyService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../utils/actor';
import { nameListingTargets } from '../../utils/name-listing-targets';
import { extractPaginationParams, getPaginationResponse } from '../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../utils/route-factory';

/** The admin queue read side, structurally typed so both vertical services fit. */
interface ReplyQueueReader {
    listForModeration: (
        input: Record<string, unknown> & { readonly actor: ReturnType<typeof getActorFromContext> }
    ) => Promise<{
        data?: { items: { readonly listingId: string }[]; total: number };
        error?: { code: ConstructorParameters<typeof ServiceError>[0]; message: string };
    }>;
}

/**
 * Builds the two admin routes of one vertical.
 *
 * @param input.permission - The vertical's review-moderate permission.
 * @param input.service - The vertical's reply write service (for `moderateReply`).
 * @param input.queue - The vertical's admin queue service.
 * @param input.tag - OpenAPI tag of the vertical.
 * @param input.label - Human label of the vertical for summaries (`venue`, `experience`).
 * @returns The list and moderate routes.
 */
export function createListingReviewReplyAdminRoutes(input: {
    readonly permission: PermissionEnum;
    readonly service: ListingReviewReplyService;
    readonly queue: ReplyQueueReader;
    readonly tag: string;
    readonly label: 'venue' | 'experience';
}) {
    const { permission, service, queue, tag, label } = input;

    const list = createAdminListRoute({
        method: 'get',
        path: '/replies',
        summary: `List owner replies to ${label} reviews (admin)`,
        description: `Returns a paginated moderation queue of live owner replies, newest first. Requires ${permission}.`,
        tags: [tag, 'Admin'],
        anyOfPermissions: [[permission]],
        requestQuery: ListingReviewReplyAdminListQuerySchema.omit({
            page: true,
            pageSize: true
        }).shape,
        responseSchema: ListingReviewReplyAdminItemSchema,
        handler: async (ctx, _params, _body, query) => {
            const actor = getActorFromContext(ctx);
            const { page, pageSize } = extractPaginationParams(query || {});
            const filters = (query || {}) as Partial<ListingReviewReplyAdminListQuery>;
            const result = await queue.listForModeration({
                page,
                pageSize,
                listingId: filters.listingId,
                moderationState: filters.moderationState,
                actor
            });
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            return {
                items: await nameListingTargets({
                    rows: result.data?.items ?? [],
                    permissions: actor.permissions,
                    targetOf: (row) => ({ type: label, id: row.listingId })
                }),
                pagination: getPaginationResponse(result.data?.total ?? 0, { page, pageSize })
            };
        }
    });

    const moderate = createAdminRoute({
        method: 'post',
        path: '/replies/{id}/moderate',
        summary: `Moderate an owner reply to a ${label} review (admin)`,
        description: `Approves or rejects (hides) an owner reply. Requires ${permission}.`,
        tags: [tag, 'Admin'],
        anyOfPermissions: [[permission]],
        requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
        requestBody: ReviewModerateInputSchema,
        responseSchema: ListingReviewReplySchema,
        handler: async (
            ctx: Context,
            params: Record<string, unknown>,
            body: Record<string, unknown>
        ) => {
            const actor = getActorFromContext(ctx);
            const { decision, reason } = ReviewModerateInputSchema.parse(body);
            const result = await service.moderateReply({
                id: params.id as string,
                decision,
                reason,
                actor
            });
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            return result.data.reply;
        }
    });

    return { list, moderate } as const;
}
