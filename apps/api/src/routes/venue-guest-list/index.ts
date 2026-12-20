/**
 * Venue guest list route routers (HOS-2274). Mounted in `routes/index.ts`:
 *
 * - `protectedVenueGuestListOwnerRoutes` at `/api/v1/protected/venues`
 * - `protectedGuestListEntryRoutes` at `/api/v1/protected/guest-list-entries`
 * - `protectedMyGuestListEntryRoutes` at `/api/v1/protected/me/guest-list-entries`
 * - `publicVenueGuestListRoutes` at `/api/v1/public/venues`
 *
 * @module routes/venue-guest-list
 */
import { createRouter } from '../../utils/create-app';
import {
    protectedCloseVenueGuestListRoute,
    protectedExportVenueGuestListRoute,
    protectedGetVenueGuestListRoute,
    protectedMarkVenueGuestListEntryRoute,
    protectedPutVenueGuestListRoute
} from './owner';
import { publicGetVenueGuestListStatusRoute } from './public';
import {
    protectedCancelMyGuestListEntryRoute,
    protectedListMyGuestListEntriesRoute,
    protectedRegisterGuestListEntryRoute
} from './tourist';

const owner = createRouter();
// The CSV path is registered before the JSON one: both end in `guest-list`.
owner.route('/', protectedExportVenueGuestListRoute);
owner.route('/', protectedGetVenueGuestListRoute);
owner.route('/', protectedPutVenueGuestListRoute);
owner.route('/', protectedCloseVenueGuestListRoute);
owner.route('/', protectedMarkVenueGuestListEntryRoute);

const register = createRouter();
register.route('/', protectedRegisterGuestListEntryRoute);

const mine = createRouter();
mine.route('/', protectedListMyGuestListEntriesRoute);
mine.route('/', protectedCancelMyGuestListEntryRoute);

const status = createRouter();
status.route('/', publicGetVenueGuestListStatusRoute);

export {
    mine as protectedMyGuestListEntryRoutes,
    owner as protectedVenueGuestListOwnerRoutes,
    register as protectedGuestListEntryRoutes,
    status as publicVenueGuestListRoutes
};
