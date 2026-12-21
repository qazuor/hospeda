/**
 * Venue notification route routers (HOS-2266). Mounted in `routes/index.ts`:
 *
 * - `protectedVenueNotificationRoutes` at `/api/v1/protected/venues`
 * - `protectedMyVenueNotificationRoutes` at `/api/v1/protected/me/venue-notifications`
 * - `publicVenueNotificationRoutes` at `/api/v1/public/venue-notifications` (HOS-2267 6.5: unsubscribe; OQ-6: re-arm)
 *
 * @module routes/venue-notification
 */
import { createRouter } from '../../utils/create-app';
import { protectedDeleteVenueFollowRoute } from './deleteFollow';
import { protectedDeleteVenueEventSubscriptionRoute } from './deleteSubscription';
import { protectedGetVenueFollowersSummaryRoute } from './getFollowersSummary';
import { protectedGetVenueNotificationStateRoute } from './getState';
import { protectedListMyVenueNotificationsRoute } from './listMine';
import { publicVenueRearmRoutes } from './public-rearm';
import { publicVenueNotificationRoutes as publicVenueUnsubscribeRoutes } from './public-unsubscribe';
import { protectedPutVenueFollowRoute } from './putFollow';
import { protectedPutVenueEventSubscriptionRoute } from './putSubscription';

const venues = createRouter();
venues.route('/', protectedPutVenueFollowRoute);
venues.route('/', protectedDeleteVenueFollowRoute);
venues.route('/', protectedPutVenueEventSubscriptionRoute);
venues.route('/', protectedDeleteVenueEventSubscriptionRoute);
venues.route('/', protectedGetVenueNotificationStateRoute);
venues.route('/', protectedGetVenueFollowersSummaryRoute);

const publicNotices = createRouter();
publicNotices.route('/', publicVenueUnsubscribeRoutes);
publicNotices.route('/', publicVenueRearmRoutes);

const mine = createRouter();
mine.route('/', protectedListMyVenueNotificationsRoute);

export {
    mine as protectedMyVenueNotificationRoutes,
    publicNotices as publicVenueNotificationRoutes,
    venues as protectedVenueNotificationRoutes
};
