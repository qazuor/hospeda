/**
 * GET /api/v1/protected/venues/{id}/engagement
 *
 * Contact attempts and favorites of one owned venue (HOS-2187), from the same
 * reader as the accommodation and experience `/stats` routes and the MCP tool,
 * so the owner panel and the assistant report the same numbers for the same
 * window (Argentina calendar days, `1d` included).
 *
 * @module routes/venue/protected/engagement
 */

import { VerticalEnum } from '@repo/schemas';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    ENGAGEMENT_CAPABILITIES,
    engagementRouteBase
} from '../../listing-engagement/engagement-stats';

export const protectedVenueEngagementRoute = createProtectedRoute({
    ...engagementRouteBase({
        vertical: VerticalEnum.VENUE,
        tag: 'Venue',
        path: '/{id}/engagement'
    }),
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        capabilities: [...ENGAGEMENT_CAPABILITIES]
    }
});
