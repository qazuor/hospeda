import { NearbyPoiQuerySchema, NearbyPoiSchema, PaginationResultSchema } from '@repo/schemas';
import {
    type DiscoveryVertical,
    ListingDiscoveryService,
    ListingSimilarInputSchema,
    TOP_RATED_DISCOVERY_PAGE_SIZE
} from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { withPublicIsFeaturedList } from '../utils/accommodation-featured';
import { createGuestActor } from '../utils/actor';
import { apiLogger } from '../utils/logger';
import { calculatePagination } from '../utils/pagination';
import { projectPublicListings } from '../utils/public-listing-projector';
import { createPublicRoute } from '../utils/route-factory';

const service = new ListingDiscoveryService({ logger: apiLogger });

/** Creates the three public discovery reads for a venue or experience router. */
export function createListingDiscoveryRoutes({
    vertical,
    cardSchema
}: {
    readonly vertical: DiscoveryVertical;
    readonly cardSchema: z.ZodType;
}) {
    const tags = [{ venue: 'Venue', experience: 'Experience' }[vertical]];
    const project = async (
        ctx: Context,
        listings: readonly Awaited<ReturnType<typeof service.getSimilar>>[number][]
    ) =>
        withPublicIsFeaturedList(
            await projectPublicListings({
                vertical,
                listings,
                onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
            })
        );

    return {
        similar: createPublicRoute({
            method: 'get',
            path: '/{id}/similar',
            summary: `Get similar ${vertical} listings`,
            description: 'Returns published listings of the same type in the same destination.',
            tags,
            requestParams: ListingSimilarInputSchema.pick({ id: true }).shape,
            requestQuery: ListingSimilarInputSchema.pick({ limit: true }).shape,
            responseSchema: z.array(cardSchema),
            handler: async (ctx, params, _body, query) =>
                project(
                    ctx,
                    await service.getSimilar({
                        vertical,
                        params: { id: params.id as string, limit: query?.limit }
                    })
                ),
            options: { customRateLimit: { requests: 200, windowMs: 60000 } }
        }),
        nearbyPois: createPublicRoute({
            method: 'get',
            path: '/{slug}/nearby-pois',
            summary: `Get points of interest near a ${vertical} listing`,
            description:
                'Returns ranked POIs, or an empty list when the public listing or pin is absent.',
            tags,
            requestParams: { slug: z.string().min(1).max(255) },
            requestQuery: NearbyPoiQuerySchema.shape,
            responseSchema: z.object({ items: z.array(NearbyPoiSchema) }),
            handler: async (_ctx, params, _body, query) => ({
                items: await service.getNearbyPois({
                    vertical,
                    params: {
                        slug: params.slug as string,
                        radius: query?.radius,
                        limit: query?.limit
                    },
                    actor: createGuestActor()
                })
            }),
            options: { customRateLimit: { requests: 100, windowMs: 60000 } }
        }),
        topRated: createPublicRoute({
            method: 'get',
            path: '/destination/{destinationId}/top-rated',
            summary: `Get top-rated ${vertical} listings by destination`,
            description: 'Returns the highest-rated public listings in a destination.',
            tags,
            requestParams: { destinationId: z.string().uuid() },
            responseSchema: PaginationResultSchema(cardSchema),
            handler: async (ctx, params) => {
                const pageSize = TOP_RATED_DISCOVERY_PAGE_SIZE;
                const data = await project(
                    ctx,
                    await service.getTopRatedByDestination({
                        vertical,
                        params: { destinationId: params.destinationId as string, pageSize }
                    })
                );
                return {
                    data,
                    pagination: calculatePagination({ page: 1, pageSize, total: data.length })
                };
            }
        })
    };
}
