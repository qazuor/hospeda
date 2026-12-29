/**
 * Departure reservation routers, traveller side (HOS-1040). The owner's side
 * lives with the experience routes.
 */
import { createRouter } from '../../utils/create-app';
import {
    protectedCancelMyExperienceReservationRoute,
    protectedListMyExperienceReservationsRoute,
    protectedRequestExperienceReservationRoute
} from './protected/guest';

const requestRoutes = createRouter();
requestRoutes.route('/', protectedRequestExperienceReservationRoute);

const myRoutes = createRouter();
myRoutes.route('/', protectedListMyExperienceReservationsRoute);
myRoutes.route('/', protectedCancelMyExperienceReservationRoute);

export {
    myRoutes as protectedMyExperienceReservationRoutes,
    requestRoutes as protectedExperienceReservationRoutes
};
