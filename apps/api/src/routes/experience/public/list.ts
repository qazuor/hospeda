/**
 * Public experience list endpoint (T-019)
 * Returns a paginated list of visible experience listings with filtering and sorting.
 *
 * Visibility contract: only listings with publicationStatus=PUBLISHED are returned
 * (V6.9b, HOS-1641). The ExperienceService._executeSearch / _executeCount force these gates
 * AFTER the caller's scalar filters (mirroring the venue service), so no query
 * param can widen the result set to unpublished listings.
 *
 * Sorting: `featuredFirst` is FORCED to `true` server-side. The client cannot
 * opt out; featured experiences stay ahead of non-featured experiences within any sort.
 */

import { ownerPromotionModel } from '@repo/db';
import {
    ExperiencePublicListItemSchema,
    type ExperienceSearchHttp,
    ExperienceSearchHttpSchema,
    httpToDomainExperienceSearch,
    ServiceErrorCode
} from '@repo/schemas';
import { ExperienceService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { withPublicIsFeaturedList } from '../../../utils/accommodation-featured';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { projectPublicListings } from '../../../utils/public-listing-projector';
import { createPublicListRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/**
 * GET /api/v1/public/experiences
 * List experience listings — Public endpoint.
 *
 * All filter params from ExperienceSearchHttpSchema are converted to the domain
 * search input via httpToDomainExperienceSearch and forwarded to
 * experienceService.search(), which force-filters deletedAt=null and applies
 * scalar filters (type, destinationId, isFeatured, ownerId, minRating, maxRating)
 * and the price filter (minPrice / maxPrice in centavos, includeNoPrice; HOS-3052).
 */
export const publicListExperiencesRoute = createPublicListRoute({
    method: 'get',
    path: '/',
    summary: 'List experience listings',
    description: 'Returns a paginated list of public experience listings',
    tags: ['Experience'],
    requestQuery: ExperienceSearchHttpSchema.shape,
    responseSchema: ExperiencePublicListItemSchema,
    handler: async (ctx, _params, _body, query) => {
        const httpQuery = (query ?? {}) as ExperienceSearchHttp;
        const domainParams = httpToDomainExperienceSearch(httpQuery);

        // HOS-3052: an inverted price range is a malformed query (400), not an
        // empty result. Per-field shape (integer, >= 0) is already enforced by
        // `ExperienceSearchHttpSchema`.
        if (
            domainParams.minPrice !== undefined &&
            domainParams.maxPrice !== undefined &&
            domainParams.minPrice > domainParams.maxPrice
        ) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'minPrice must be less than or equal to maxPrice',
                { field: 'minPrice' },
                'INVALID_PRICE_RANGE'
            );
        }

        const actor = getActorFromContext(ctx);
        const { page, pageSize } = extractPaginationParams(query || {});

        const result = await experienceService.search(actor, {
            ...domainParams,
            page,
            pageSize,
            // Forced server-side: featured experiences always appear first on the public listing.
            featuredFirst: true
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        // HOS-1049: a card is not the paid presentation. A list resolves no
        // entitlement (one owner lookup per card would turn a page into 24
        // extra round trips), and `meetingPointDirections` is named on
        // `ExperiencePublicSchema` — so it is withheld here unconditionally,
        // through the same gate the detail routes use.
        const projected = await projectPublicListings({
            vertical: 'experience',
            listings: result.data?.items || [],
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
        // HOS-2705: presence-only «Promo» / «VIP» badge, as the venue list does.
        const badges = await ownerPromotionModel.findExperienceIdsWithActivePromo({
            experienceIds: projected.map((item) => item.id)
        });
        const items = withPublicIsFeaturedList(
            projected.map((item) => ({ ...item, promoBadge: badges.get(item.id) }))
        );

        return {
            items,
            pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
        };
    },
    options: {
        customRateLimit: { requests: 200, windowMs: 60000 }
    }
});
