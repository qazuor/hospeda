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
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { readGoogleCalendars } from './calendarGoogle.shared';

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

        // A multi-unit listing answers UNIT_REQUIRED: each unit has its own (HOS-4098).
        await assertOccupancyManageAccess({ actor, accommodationId, withoutUnit: true });

        return readGoogleCalendars({ accommodationId, unitId: null });
    }
});
