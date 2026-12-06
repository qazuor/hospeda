/**
 * GET /api/v1/protected/experiences/{id}/stats
 *
 * Contact attempts and favorites of one owned experience (HOS-2187). See
 * `routes/listing-engagement/engagement-stats.ts` for the contract.
 *
 * @module routes/experience/protected/engagementStats
 */

import { VerticalEnum } from '@repo/schemas';
import { createListingEngagementRoute } from '../../listing-engagement/engagement-stats';

export const protectedExperienceEngagementStatsRoute = createListingEngagementRoute({
    vertical: VerticalEnum.EXPERIENCE,
    tag: 'Experience'
});
