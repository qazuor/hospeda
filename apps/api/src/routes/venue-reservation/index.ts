/**
 * Venue reservation route aggregator (HOS-2275): the guest's side. The owner's
 * side lives with the venue routes (`routes/venue/protected/`) and the public
 * availability read with the public venue routes.
 *
 * Routers by URL prefix:
 * `/protected/venue-reservations` (request),
 * `/protected/me/venue-reservations` (the caller's own list, cancel and, for a group
 * organizer, closing the invite link),
 * `/protected/venue-group-invites` (join, HOS-2277),
 * `/protected/me/venue-group-memberships` (the caller's memberships and leaving) and
 * `/public/venue-group-invites` (the invite page's read).
 */
import { createRouter } from '../../utils/create-app';
import {
    protectedCloseVenueGroupLinkRoute,
    protectedJoinVenueGroupRoute,
    protectedLeaveVenueGroupRoute,
    protectedListMyVenueGroupMembershipsRoute
} from './protected/group';
import {
    protectedCancelMyVenueReservationRoute,
    protectedListMyVenueReservationsRoute,
    protectedRequestVenueReservationRoute
} from './protected/guest';
import { publicGetVenueGroupInviteRoute } from './public/groupInvite';

const requestRoutes = createRouter();
requestRoutes.route('/', protectedRequestVenueReservationRoute);

const myRoutes = createRouter();
myRoutes.route('/', protectedListMyVenueReservationsRoute);
myRoutes.route('/', protectedCancelMyVenueReservationRoute);
myRoutes.route('/', protectedCloseVenueGroupLinkRoute);

const joinRoutes = createRouter();
joinRoutes.route('/', protectedJoinVenueGroupRoute);

const membershipRoutes = createRouter();
membershipRoutes.route('/', protectedListMyVenueGroupMembershipsRoute);
membershipRoutes.route('/', protectedLeaveVenueGroupRoute);

const publicInviteRoutes = createRouter();
publicInviteRoutes.route('/', publicGetVenueGroupInviteRoute);

export {
    joinRoutes as protectedVenueGroupInviteRoutes,
    membershipRoutes as protectedMyVenueGroupMembershipRoutes,
    myRoutes as protectedMyVenueReservationRoutes,
    publicInviteRoutes as publicVenueGroupInviteRoutes,
    requestRoutes as protectedVenueReservationRoutes
};
