/**
 * Admin venue reviews list endpoint.
 * Returns all venue reviews including pending ones.
 */
import { ModerationStatusEnum, PermissionEnum, VenueReviewSchema } from '@repo/schemas';
import { ServiceError, VenueReviewService } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../../utils/actor';
import { withListingReviewAuthors } from '../../../../utils/listing-review-author';
import { apiLogger } from '../../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../../utils/pagination';
import { createAdminListRoute } from '../../../../utils/route-factory';

const venueReviewService = new VenueReviewService({ logger: apiLogger });

/**
 * GET /api/v1/admin/venues/reviews
 * List all venue reviews — Admin endpoint.
 *
 * Returns all reviews including PENDING and REJECTED (not filtered to APPROVED
 * like the public list). Requires VENUE_MODERATE_REVIEW permission.
 *
 * The moderation UI sends `status` as the *moderation* state (e.g. PENDING).
 * It is declared in `requestQuery` so the admin-list factory (a) whitelists it
 * — otherwise it is rejected as an unknown param with VALIDATION_ERROR
 * — and (b) validates and forwards it to the handler. It is then mapped to a
 * `moderationState` filter via the dedicated `listForModeration` service
 * method, NOT the base `adminList` `status` param (which means `lifecycleState`).
 *
 * `venueId` (HOS-2051) narrows the list to one venue listing: the per-listing
 * moderation panel sends the id of its own listing, so a moderator opening
 * venue A sees only A's reviews. It is a filter, not a requirement — without
 * it the list keeps returning every listing, as the global moderation view
 * expects. Non-UUID values are rejected with 400 VALIDATION_ERROR.
 *
 * `sort` (HOS-4156) orders by age before paginating (`createdAt:asc` is the
 * moderation queue, oldest first); without it the order is unspecified, as before.
 */
export const adminListVenueReviewsRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List all venue reviews (admin)',
    description:
        'Returns a paginated list of all venue reviews with full admin details, including pending and rejected reviews. Accepts an optional `venueId` filter to narrow the list to one venue listing and an optional `sort` by `createdAt`.',
    tags: ['Venue Reviews', 'Admin'],
    anyOfPermissions: [[PermissionEnum.VENUE_MODERATE_REVIEW]],
    requestQuery: {
        status: z.nativeEnum(ModerationStatusEnum).optional(),
        venueId: z.string().uuid().optional(),
        sort: z.enum(['createdAt:asc', 'createdAt:desc']).optional()
    },
    responseSchema: VenueReviewSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { page, pageSize } = extractPaginationParams(query || {});
        const moderationState = (query as { status?: ModerationStatusEnum } | undefined)?.status;
        const venueId = (query as { venueId?: string } | undefined)?.venueId;
        const sort = (query as { sort?: 'createdAt:asc' | 'createdAt:desc' } | undefined)?.sort;

        const result = await venueReviewService.listForModeration(actor, {
            moderationState,
            venueId,
            sort,
            page,
            pageSize
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return {
            items: await withListingReviewAuthors(result.data?.items ?? []),
            pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
        };
    }
});
