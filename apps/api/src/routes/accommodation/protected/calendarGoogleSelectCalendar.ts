/**
 * PUT /api/v1/protected/accommodations/:id/calendar-sync/google/calendar
 *
 * Chooses which calendar of the connected Google account an accommodation
 * syncs, then re-syncs (HOS-3112). The chosen id is validated against the
 * account's own calendar list server-side. When the calendar changes, the
 * occupancy rows written from the previous one are removed entirely. An optional
 * `eventScope` changes which events block days (HOS-4604).
 *
 * Gate model mirrors `calendarSync.ts`. Errors: no connection 404, a calendar
 * that is not in the account 400, Google unreachable 503.
 *
 * @module routes/accommodation/protected/calendarGoogleSelectCalendar
 */

import {
    AccommodationIdSchema,
    type SelectGoogleCalendarBody,
    SelectGoogleCalendarBodySchema,
    type SelectGoogleCalendarResponse,
    SelectGoogleCalendarResponseSchema,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { selectGoogleCalendar } from '../../../services/google-calendar/google-calendar-selection.service';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

/**
 * PUT /api/v1/protected/accommodations/:id/calendar-sync/google/calendar
 */
export const protectedCalendarGoogleSelectCalendarRoute = createProtectedRoute({
    method: 'put',
    actAs: 'DENY',
    path: '/{id}/calendar-sync/google/calendar',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // Same gate as `calendarSync.ts`: the `externalSync` trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Choose which Google calendar to sync (owner)',
    description:
        'Selects one calendar of the connected Google account as the occupancy source and ' +
        're-syncs. Previous Google occupancy rows are replaced, not merged. Requires ownership, ' +
        'ACCOMMODATION_OCCUPANCY_MANAGE and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement. ' +
        '404 without an active connection; 400 when the id is not one of the account calendars.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    requestBody: SelectGoogleCalendarBodySchema,
    responseSchema: SelectGoogleCalendarResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ): Promise<SelectGoogleCalendarResponse> => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;
        const { calendarId, eventScope } = body as SelectGoogleCalendarBody;

        await assertOccupancyManageAccess({ actor, accommodationId });

        const result = await selectGoogleCalendar({
            accommodationId,
            calendarId,
            eventScope
        });
        switch (result.status) {
            case 'not_connected':
                throw new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    'There is no active Google Calendar connection for this accommodation.'
                );
            case 'invalid_calendar':
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'That calendar does not belong to the connected Google account.'
                );
            case 'upstream_error':
                throw new ServiceError(
                    ServiceErrorCode.SERVICE_UNAVAILABLE,
                    'We could not read your Google calendars. Try again in a moment.'
                );
            case 'ok':
                return {
                    calendarId: result.calendarId,
                    calendarName: result.calendarName,
                    sync: result.sync
                };
        }
    }
});
