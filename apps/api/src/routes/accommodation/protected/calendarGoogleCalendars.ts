/**
 * GET /api/v1/protected/accommodations/:id/calendar-sync/google/calendars
 *
 * Lists the calendars of the Google account connected to an accommodation, so
 * the host can pick which one feeds the occupancy calendar (HOS-3112).
 *
 * Gate model mirrors `calendarSync.ts`: ownership + `ACCOMMODATION_OCCUPANCY_MANAGE`
 * (a foreign listing answers 404, never 403) and the external-sync entitlement.
 * No connection answers 404; a Google failure answers 503.
 *
 * @module routes/accommodation/protected/calendarGoogleCalendars
 */

import {
    AccommodationIdSchema,
    type GoogleCalendarListResponse,
    GoogleCalendarListResponseSchema,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { listGoogleCalendars } from '../../../services/google-calendar/google-calendar-selection.service';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

/**
 * GET /api/v1/protected/accommodations/:id/calendar-sync/google/calendars
 */
export const protectedCalendarGoogleCalendarsRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/calendar-sync/google/calendars',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // Same gate as `calendarSync.ts`: the `externalSync` trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'List the Google calendars of the connected account (owner)',
    description:
        'Returns the calendars (name, colour, primary flag) of the Google account connected to ' +
        'the accommodation and the one currently synced. Requires ownership, ' +
        'ACCOMMODATION_OCCUPANCY_MANAGE and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement. ' +
        '404 when there is no active Google connection; 503 when Google cannot be reached.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    responseSchema: GoogleCalendarListResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>
    ): Promise<GoogleCalendarListResponse> => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;

        await assertOccupancyManageAccess({ actor, accommodationId });

        const result = await listGoogleCalendars({ accommodationId });
        if (result.status === 'not_connected') {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'There is no active Google Calendar connection for this accommodation.'
            );
        }
        if (result.status === 'upstream_error') {
            throw new ServiceError(
                ServiceErrorCode.SERVICE_UNAVAILABLE,
                'We could not read your Google calendars. Try again in a moment.'
            );
        }
        return {
            calendars: [...result.calendars],
            selectedCalendarId: result.selectedCalendarId,
            storedCalendarMissing: result.storedCalendarMissing
        };
    }
});
