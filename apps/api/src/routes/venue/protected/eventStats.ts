/**
 * GET /api/v1/protected/venues/{id}/events/stats
 *
 * Per-event statistics of a venue agenda (HOS-2265): for each event of the
 * owner's agenda, `views` (impressions) and `ticketClicks` over a rolling
 * window of 7, 30 or 90 days. Future metrics («Avisame», guest list) answer
 * `null` ("not measured"). The QR-scans column is out of v1 (HOS-2276).
 *
 * Gate is the `venue_event_stats` entitlement (venue premium, or the advanced
 * statistics add-on of HOS-2938's new version), through the authorization
 * pipeline — never a role. A foreign or missing listing answers 404, never 403.
 *
 * @module routes/venue/protected/eventStats
 */

import {
    EntitlementKeyEnum,
    type ServiceErrorCode,
    VenueEventStatsOutputSchema,
    VenueEventStatsWindowSchema,
    VerticalEnum
} from '@repo/schemas';
import { getVenueEventStats, VenueService } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against: importing
// `ServiceError` from the package ROOT yields a DIFFERENT class under the test
// resolver, and `instanceof` then fails — a NOT_FOUND answered as a 500.
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { z } from 'zod';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const venueService = new VenueService({ logger: apiLogger });

/**
 * GET /api/v1/protected/venues/{id}/events/stats?window=7d|30d|90d
 *
 * Requires `venue_event_stats` in the VENUE vertical. Listing access hides
 * non-owned ids as 404 before the service is called.
 */
export const protectedGetVenueEventStatsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/events/stats',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        capabilities: [EntitlementKeyEnum.VENUE_EVENT_STATS]
    },
    summary: 'Get per-event statistics of a venue agenda',
    description:
        'Returns per-event views (impressions) and ticket clicks over a rolling window of 7, 30 or 90 days, in agenda order. Requires venue_event_stats.',
    tags: ['Venue', 'Venue Events'],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestQuery: {
        window: VenueEventStatsWindowSchema.default('30d')
    },
    responseSchema: VenueEventStatsOutputSchema,
    handler: async (
        _ctx: Context,
        params: Record<string, unknown>,
        _body: unknown,
        query: Record<string, unknown> = {}
    ) => {
        const venueId = params.id as string;
        const window = query.window as z.infer<typeof VenueEventStatsWindowSchema>;
        // TYPE-WORKAROUND: access the protected `model` via cast to avoid `any`, the
        // same accessor the FAQ, media and menu routes use to hand the venue model
        // to a standalone venue helper.
        const model = (
            venueService as unknown as { model: Parameters<typeof getVenueEventStats>[0] }
        ).model;
        const result = await getVenueEventStats(model, { venueId, window });
        if (result.error) {
            throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
        }
        return result.data;
    },
    options: {
        customRateLimit: { requests: 60, windowMs: 60_000 }
    }
});
