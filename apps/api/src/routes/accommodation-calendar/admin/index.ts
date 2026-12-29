/**
 * Admin routes over the calendar connections of every owner (HOS-3809), mounted at
 * `/api/v1/admin/accommodation-calendars`.
 *
 * @module routes/accommodation-calendar/admin
 */
import { createRouter } from '../../../utils/create-app';
import { adminListAccommodationCalendarsRoute } from './list';
import { adminRetryAccommodationCalendarRoute } from './retry';

const app = createRouter();

// GET / - every calendar connection, failed ones first
app.route('/', adminListAccommodationCalendarsRoute);

// POST /{accommodationId}/sync - run the same sync the host's button runs (HOS-3819)
app.route('/', adminRetryAccommodationCalendarRoute);

export { app as adminAccommodationCalendarRoutes };
