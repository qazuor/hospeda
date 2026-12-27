/**
 * GET /api/v1/public/accommodations/by-destination
 * Get accommodations filtered by destination
 */

import { findUnitSummariesForPage, type ListingUnitSummary } from '@repo/db';
import {
    ACCOMMODATION_FAMILY_FILTERS,
    type AccommodationFamily,
    AccommodationPublicListItemSchema,
    ServiceErrorCode,
    type UnitNoun
} from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { createGuestActor } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { projectPublicAccommodations } from '../../../utils/public-accommodation-projection';
import { createPublicRoute } from '../../../utils/route-factory';

// Initialize service once
const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * Handler for getting accommodations by destination
 * Simplified handler that focuses on business logic
 *
 * @param c - Hono context
 * @returns Accommodations list data
 */
const getByDestinationHandler = async (c: Context, query?: Record<string, unknown>) => {
    const { destinationId } = c.req.param();
    const family = query?.family as 'SINGLE' | 'MULTI' | undefined;

    // Create guest actor for public endpoint
    const actor = createGuestActor();

    // Validate required parameters
    if (!destinationId) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'destination ID is required');
    }

    // Get accommodations by destination
    const result = await accommodationService.getByDestination(actor, {
        destinationId,
        page: 1,
        pageSize: 20,
        ...(family === undefined ? {} : { family })
    });

    if (result.error) {
        throw new ServiceError(result.error.code, result.error.message);
    }

    // Apply owner-effective paid-field grants before the public response is cached.
    const data = result.data ?? { accommodations: [] };
    const pageItems = Array.isArray(data.accommodations) ? data.accommodations : [];
    const gatedItems = await projectPublicAccommodations({
        listings: pageItems,
        onEffectiveSetFailure: () => c.header('Cache-Control', 'no-store')
    });

    // HOS-55: the unit summary of the complexes and hotels of this page, in one query.
    // None when the page has only common listings.
    const complexIds = pageItems
        .filter((accommodation) => hasUnits(accommodation as FamilyColumns))
        .map((accommodation) => accommodation.id);
    const unitSummaries =
        complexIds.length === 0
            ? new Map<string, ListingUnitSummary>()
            : await findUnitSummariesForPage({ accommodationIds: complexIds, params: {} });

    const accommodations = pageItems.map((accommodation, index) => ({
        ...gatedItems[index],
        // HOS-929: the public `isFeatured` is derived from `featuredByEntitlement`
        // (the only featuring source since HOS-1419); the raw column itself is
        // stripped by the public schema (never in its pick).
        isFeatured: resolvePublicIsFeatured(accommodation),
        ...buildUnitFields({
            listing: accommodation as FamilyColumns,
            summary: unitSummaries.get(accommodation.id)
        })
    }));

    // The SPEC-291 isVerified owner-entitlement gate was removed with the
    // legacy billing system (HOS-1416); `isVerified` is emitted as stored.
    return { accommodations };
};

/**
 * Route definition using createSimpleRoute factory
 * ✅ 80% less boilerplate than manual createRoute
 */
export const getByDestinationRoute = createPublicRoute({
    method: 'get',
    path: '/destination/{destinationId}',
    summary: 'Get accommodations by destination',
    description: 'Retrieve all accommodations for a specific destination',
    tags: ['Accommodations'],
    requestParams: { destinationId: z.string().uuid() },
    requestQuery: { family: z.enum(ACCOMMODATION_FAMILY_FILTERS).optional() },
    responseSchema: z.object({ accommodations: z.array(AccommodationPublicListItemSchema) }),
    handler: async (c: Context, _params, _body, query) => getByDestinationHandler(c, query)
});

// Export handler for use in route registration (compatibility)
export { getByDestinationHandler };

/** The HOS-55 columns of a listing row. The domain type does not declare them. */
type FamilyColumns = {
    readonly family?: AccommodationFamily;
    readonly unitNoun?: UnitNoun | null;
};

/** Whether a row is a complex or hotel. */
function hasUnits(listing: FamilyColumns): boolean {
    return (listing.family ?? 'SINGLE') !== 'SINGLE';
}

/** The HOS-55 unit fields of one item. In a common listing they are undefined. */
function buildUnitFields({
    listing,
    summary
}: {
    readonly listing: FamilyColumns;
    readonly summary: ListingUnitSummary | undefined;
}): {
    family?: AccommodationFamily;
    unitNoun?: UnitNoun | null;
    unitCount?: number;
    unitGroupSummaries?: ListingUnitSummary['unitGroupSummaries'];
    matchedPlaces?: number;
} {
    const family = listing.family ?? 'SINGLE';
    if (family === 'SINGLE') return { family: undefined, unitNoun: undefined };
    return { family, unitNoun: listing.unitNoun ?? null, ...summary };
}
