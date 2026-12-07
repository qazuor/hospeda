/**
 * GET /api/v1/protected/experiences/{id}/stats
 *
 * Contact attempts and favorites of one owned experience (HOS-2187). See
 * `routes/listing-engagement/engagement-stats.ts` for the contract.
 *
 * @module routes/experience/protected/engagementStats
 */

import { VerticalEnum } from '@repo/schemas';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    ENGAGEMENT_CAPABILITIES,
    engagementRouteBase
} from '../../listing-engagement/engagement-stats';

export const protectedExperienceEngagementStatsRoute = createProtectedRoute({
    ...engagementRouteBase({ vertical: VerticalEnum.EXPERIENCE, tag: 'Experience' }),
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'READ_OWN',
        idParam: 'id',
        capabilities: [...ENGAGEMENT_CAPABILITIES]
    }
});
