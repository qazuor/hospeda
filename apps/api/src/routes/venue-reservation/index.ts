/**
 * Venue reservation route aggregator (HOS-2275): the guest's side. The owner's
 * side lives with the venue routes (`routes/venue/protected/`) and the public
 * availability read with the public venue routes.
 *
 * Two routers because the two URL prefixes differ:
 * `/protected/venue-reservations` (request) and
 * `/protected/me/venue-reservations` (the caller's own list and cancel).
 */
import { createRouter } from '../../utils/create-app';
import {
    protectedCancelMyVenueReservationRoute,
    protectedListMyVenueReservationsRoute,
    protectedRequestVenueReservationRoute
} from './protected/guest';

const requestRoutes = createRouter();
requestRoutes.route('/', protectedRequestVenueReservationRoute);

const myRoutes = createRouter();
myRoutes.route('/', protectedListMyVenueReservationsRoute);
myRoutes.route('/', protectedCancelMyVenueReservationRoute);

export {
    myRoutes as protectedMyVenueReservationRoutes,
    requestRoutes as protectedVenueReservationRoutes
};
