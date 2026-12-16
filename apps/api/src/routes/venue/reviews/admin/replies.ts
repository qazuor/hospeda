/**
 * Admin moderation of owner replies to venue reviews (HOS-2707):
 * `GET /api/v1/admin/venues/reviews/replies` and
 * `POST /api/v1/admin/venues/reviews/replies/:id/moderate`.
 * @see ../../../listing-review-reply/admin-routes.ts
 */
import { PermissionEnum } from '@repo/schemas';
import { VenueReviewReplyAdminService, VenueReviewReplyService } from '@repo/service-core';
import { apiLogger } from '../../../../utils/logger';
import { createListingReviewReplyAdminRoutes } from '../../../listing-review-reply/admin-routes';

const routes = createListingReviewReplyAdminRoutes({
    permission: PermissionEnum.VENUE_MODERATE_REVIEW,
    service: new VenueReviewReplyService({ logger: apiLogger }),
    queue: new VenueReviewReplyAdminService({ logger: apiLogger }),
    tag: 'Venue Reviews',
    label: 'venue'
});

export const adminListVenueReviewRepliesRoute = routes.list;
export const adminModerateVenueReviewReplyRoute = routes.moderate;
