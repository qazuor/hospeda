/**
 * GET /api/v1/protected/accommodations/{id}/stats
 *
 * Contact attempts and favorites of one owned accommodation (HOS-2187). See
 * `routes/listing-engagement/engagement-stats.ts` for the contract.
 *
 * @module routes/accommodation/protected/engagementStats
 */

import { VerticalEnum } from '@repo/schemas';
import { createListingEngagementRoute } from '../../listing-engagement/engagement-stats';

export const protectedAccommodationEngagementStatsRoute = createListingEngagementRoute({
    vertical: VerticalEnum.ACCOMMODATION,
    tag: 'Accommodations'
});
