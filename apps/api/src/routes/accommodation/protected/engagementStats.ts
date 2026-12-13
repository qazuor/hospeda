/**
 * GET /api/v1/protected/accommodations/{id}/stats
 *
 * Contact attempts and favorites of one owned accommodation (HOS-2187). See
 * `routes/listing-engagement/engagement-stats.ts` for the contract.
 *
 * @module routes/accommodation/protected/engagementStats
 */

import { VerticalEnum } from '@repo/schemas';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    ENGAGEMENT_CAPABILITIES,
    engagementRouteBase
} from '../../listing-engagement/engagement-stats';

export const protectedAccommodationEngagementStatsRoute = createProtectedRoute({
    ...engagementRouteBase({ vertical: VerticalEnum.ACCOMMODATION, tag: 'Accommodations' }),
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'READ_OWN',
        idParam: 'id',
        capabilities: [...ENGAGEMENT_CAPABILITIES]
    }
});
