/**
 * GET /api/v1/admin/accommodation-calendars (HOS-3809, AC-F7b-7.1 / 7.2).
 *
 * @module routes/accommodation-calendar/admin/list
 */
import { accommodationCalendarSyncModel } from '@repo/db';
import {
    CalendarConnectionAdminFilterSchema,
    CalendarConnectionAdminSchema,
    PermissionEnum
} from '@repo/schemas';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';

/**
 * Lists the calendar connections of every accommodation, failed ones first.
 *
 * It asks for `ACCOMMODATION_UPDATE_ANY`, which only the panel roles hold.
 * `ACCOMMODATION_OCCUPANCY_VIEW` would not do: HOST holds it too, and this list crosses owners.
 * Connections awaiting the deletion of their remote calendar (`remoteDeletionPendingAt`) are
 * left out, of the total too: they are cleanup work, not a connection to show.
 * The response carries no token, vector, tag or iCal address (see `listForAdmin`).
 */
export const adminListAccommodationCalendarsRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List calendar connections (admin)',
    description:
        'Returns the calendar connections of every accommodation: failed ones first, then pending, then healthy, each group by its latest run. Connections awaiting remote deletion are left out.',
    tags: ['Accommodations'],
    requiredPermissions: [PermissionEnum.ACCOMMODATION_UPDATE_ANY],
    requestQuery: CalendarConnectionAdminFilterSchema.shape,
    responseSchema: CalendarConnectionAdminSchema,
    handler: async (_ctx, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query);
        const filters = CalendarConnectionAdminFilterSchema.parse(query ?? {});
        const { items, total } = await accommodationCalendarSyncModel.listForAdmin({
            ...filters,
            page,
            pageSize
        });
        return { items, pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});
