/**
 * Admin routes over the calendar connections of every owner (HOS-3809), mounted at
 * `/api/v1/admin/accommodation-calendars`.
 *
 * @module routes/accommodation-calendar/admin
 */
import { createRouter } from '../../../utils/create-app';
import { adminListAccommodationCalendarsRoute } from './list';

const app = createRouter();

// GET / - every calendar connection, failed ones first
app.route('/', adminListAccommodationCalendarsRoute);

export { app as adminAccommodationCalendarRoutes };
