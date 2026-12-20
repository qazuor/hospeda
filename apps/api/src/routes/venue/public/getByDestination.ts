/**
 * Public get venue listings by destination endpoint (T-042)
 * Returns a paginated list of venue listings for a specific destination.
 *
 * Delegates to VenueService.search() with a forced destinationId filter.
 * VenueService does not expose a dedicated getByDestination() method
 * (that is AccommodationService-specific); the destinationId scalar filter in
 * _executeSearch provides equivalent behaviour.
 */

import { ownerPromotionModel } from '@repo/db';
import { VenuePublicListItemSchema } from '@repo/schemas';
import { ServiceError, VenueService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { withPublicIsFeaturedList } from '../../../utils/accommodation-featured';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { projectPublicListings } from '../../../utils/public-listing-projector';
import { createPublicListRoute } from '../../../utils/route-factory';
import { withReservationsSwitch } from '../../../utils/venue-reservations-switch';

const venueService = new VenueService({ logger: apiLogger });

/**
 * GET /api/v1/public/venues/destination/:destinationId
 * List venue listings by destination — Public endpoint.
 *
 * Uses VenueService.search() with a forced destinationId filter.
 * Pagination defaults: page=1, pageSize=20.
 */
export const publicGetVenuesByDestinationRoute = createPublicListRoute({
    method: 'get',
    path: '/destination/{destinationId}',
    summary: 'Get venue listings by destination',
    description: 'Returns venue listings for a specific destination',
    tags: ['Venue'],
    requestParams: {
        destinationId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: VenuePublicListItemSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { page, pageSize } = extractPaginationParams(query || {});

        const result = await venueService.search(actor, {
            destinationId: params.destinationId as string,
            page,
            pageSize
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const projected = await withReservationsSwitch({
            items: await projectPublicListings({
                vertical: 'venue',
                listings: result.data?.items || [],
                onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
            })
        });
        const badges = await ownerPromotionModel.findVenueIdsWithActivePromo({
            venueIds: projected.map((item) => item.id)
        });
        return {
            // HOS-1792: withhold the menu file of unentitled owners.
            items: withPublicIsFeaturedList(
                projected.map((item) => ({ ...item, promoBadge: badges.get(item.id) }))
            ),
            pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
        };
    },
    options: {
        customRateLimit: { requests: 200, windowMs: 60000 }
    }
});
