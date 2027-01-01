/**
 * The Google Calendar of ONE unit of a complex or hotel (HOS-4098): starting the connect flow,
 * listing the calendars of its account and choosing which one it syncs. The flow ends in the fixed
 * callback that common listings use too (`../calendarGoogleCallback.ts`).
 *
 * Same gates as a common listing. A unit that is deleted or of another listing answers 404, before
 * Google is asked anything.
 *
 * @module routes/accommodation/protected/units/calendarGoogle
 */
import {
    GoogleCalendarListResponseSchema,
    type SelectGoogleCalendarBody,
    SelectGoogleCalendarBodySchema,
    SelectGoogleCalendarResponseSchema,
    UnitHttpParamsSchema,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess } from '@repo/service-core';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import {
    ConnectGoogleBodySchema,
    ConnectGoogleResponseSchema,
    chooseGoogleCalendar,
    readGoogleCalendars,
    startGoogleConnect
} from '../calendarGoogle.shared';
import { requireLiveUnit, toUnitScope } from './live-unit.shared';

/** POST: starts the connect flow. It creates a one-time state, so it is not a GET. */
export const protectedUnitCalendarConnectGoogleRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/units/{unitId}/calendar-sync/google/connect',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose, as in a common listing: the contract is the trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Start connecting a Google Calendar to a unit (owner)',
    description:
        'Returns the Google address where the owner gives the permission. On the way back the unit ' +
        'and the owner are checked again, and the browser lands on the web with ' +
        'calendarSync=connected, choose-calendar (connected, but the owner has to choose a ' +
        'calendar), unit-gone, duplicate or error, and the unitId. Requires ' +
        'ACCOMMODATION_OCCUPANCY_MANAGE, ownership and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestBody: ConnectGoogleBodySchema,
    responseSchema: ConnectGoogleResponseSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const { accommodationId, unitId } = toUnitScope(params);
        const { ownerId } = await assertOccupancyManageAccess({ actor, accommodationId });
        await requireLiveUnit({ accommodationId, unitId });
        const { returnTo } = body as { readonly returnTo?: string };
        return startGoogleConnect({
            ctx,
            request: {
                accommodationId,
                userId: actor.id,
                unit: { unitId, ownerId },
                ...(returnTo === undefined ? {} : { returnTo })
            }
        });
    }
});

/** GET: the calendars of the account connected to the unit. */
export const protectedUnitCalendarGoogleCalendarsRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/units/{unitId}/calendar-sync/google/calendars',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'List the Google calendars of the account of a unit (owner)',
    description:
        'Returns the calendars (name, colour, primary flag) of the Google account connected to the ' +
        'unit and the one it syncs. 404 without an active connection; 503 when Google cannot be ' +
        'reached. Requires ACCOMMODATION_OCCUPANCY_MANAGE, ownership and a live ' +
        'CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    responseSchema: GoogleCalendarListResponseSchema,
    handler: async (ctx, params) => {
        const scope = toUnitScope(params);
        await assertOccupancyManageAccess({
            actor: getActorFromContext(ctx),
            accommodationId: scope.accommodationId
        });
        await requireLiveUnit(scope);
        return readGoogleCalendars(scope);
    }
});

/** PUT: chooses the calendar of the unit. */
export const protectedUnitCalendarGoogleSelectRoute = createProtectedRoute({
    method: 'put',
    actAs: 'DENY',
    path: '/{id}/units/{unitId}/calendar-sync/google/calendar',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Choose which Google calendar a unit syncs (owner)',
    description:
        'Selects one calendar of the connected account and syncs it. The nights of the previous ' +
        'one are replaced, in this unit only. A calendar that already feeds another unit of the ' +
        'owner answers 409 CALENDAR_ALREADY_CONNECTED with the unit and the listing, and the ' +
        'previous one stays with its nights. An optional eventScope (ALL or BUSY_ONLY) changes ' +
        'which events block nights, in this unit only. 404 without an active connection; 400 when it is not ' +
        'a calendar of the account. Requires ACCOMMODATION_OCCUPANCY_MANAGE, ownership and a live ' +
        'CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestBody: SelectGoogleCalendarBodySchema,
    responseSchema: SelectGoogleCalendarResponseSchema,
    handler: async (ctx, params, body) => {
        const scope = toUnitScope(params);
        await assertOccupancyManageAccess({
            actor: getActorFromContext(ctx),
            accommodationId: scope.accommodationId
        });
        await requireLiveUnit(scope);
        const { calendarId, eventScope } = body as SelectGoogleCalendarBody;
        return chooseGoogleCalendar({ scope, calendarId, eventScope });
    }
});
