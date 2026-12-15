/**
 * Owner reply to a venue review (HOS-2707): POST/PATCH/DELETE
 * `/api/v1/protected/venues/:venueId/reviews/:reviewId/reply` and the owner's
 * `GET /api/v1/protected/venues/:venueId/reviews/received`.
 * @see ../../listing-review-reply/protected-routes.ts
 */
import { VerticalEnum } from '@repo/schemas';
import { VenueReviewReplyService } from '@repo/service-core';
import { apiLogger } from '../../../utils/logger';
import { createListingReviewReplyRoutes } from '../../listing-review-reply/protected-routes';

const routes = createListingReviewReplyRoutes({
    vertical: VerticalEnum.VENUE,
    idParam: 'venueId',
    service: new VenueReviewReplyService({ logger: apiLogger }),
    tag: 'Venue Reviews'
});

export const protectedCreateVenueReviewReplyRoute = routes.create;
export const protectedEditVenueReviewReplyRoute = routes.edit;
export const protectedDeleteVenueReviewReplyRoute = routes.remove;
export const protectedListReceivedVenueReviewsRoute = routes.received;
