/**
 * The external calendars of the units of a complex or hotel (HOS-4088): the state of all of them,
 * syncing one by hand and disconnecting it. Connecting is in `calendarConnectIcal.ts`.
 *
 * Same gates as a common listing: only syncing needs the plan, so an owner who lost it still sees
 * and disconnects what they have. A unit that is deleted or of another listing answers 404.
 *
 * @module routes/accommodation/protected/units/calendarSync
 */
import { findUnitCalendarConnections, getDb } from '@repo/db';
import {
    AccommodationIdSchema,
    CalendarDisconnectResponseSchema,
    type CalendarProviderToken,
    CalendarProviderTokenSchema,
    CalendarSyncResultSchema,
    ServiceErrorCode,
    type SyncCalendarBody,
    SyncCalendarBodySchema,
    type UnitCalendarDisconnectQuery,
    UnitCalendarDisconnectQuerySchema,
    UnitCalendarSyncStatusListResponseSchema,
    UnitHttpParamsSchema,
    VerticalEnum
} from '@repo/schemas';
import {
    assertOccupancyManageAccess,
    assertOccupancyReadAccess,
    disconnectCalendarConnection,
    ServiceError
} from '@repo/service-core';
import { getTodayInMarketTimezone } from '../../../../services/calendar-sync/date-range';
import { getActorFromContext } from '../../../../utils/actor';
import { apiLogger } from '../../../../utils/logger';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { OCCUPANCY_SOURCE_BY_PROVIDER, syncCalendar } from '../calendarSync.shared';
import { requireLiveUnit, toUnitScope } from './live-unit.shared';

/** GET: the calendars of every unit, in one query and without asking Google. */
export const protectedUnitCalendarSyncStatusRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/units/calendar-sync/status',
    summary: 'Get the external calendars of every unit (owner)',
    description:
        'Returns every live unit with one row per provider it ever connected, active or not. ' +
        'Never returns the feed URL. Requires ownership or ACCOMMODATION_VIEW_ALL; foreign rows ' +
        'answer 404 and a common listing 422 FAMILY_HAS_NO_UNITS. No entitlement gate.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: UnitCalendarSyncStatusListResponseSchema,
    handler: async (ctx, params) => {
        const accommodationId = params.id as string;
        // The shared type does not declare the family, which is a column of the row.
        const listing: { readonly id: string; readonly family?: string } =
            await assertOccupancyReadAccess({
                actor: getActorFromContext(ctx),
                accommodationId
            });
        if (listing.family === 'SINGLE') {
            const code = ServiceErrorCode.FAMILY_HAS_NO_UNITS;
            throw new ServiceError(code, 'A common listing has no units', undefined, code);
        }
        const units = await findUnitCalendarConnections({ db: getDb(), accommodationId });
        return {
            units: units.map(({ unitId, connections }) => ({
                unitId,
                connections: connections.map(({ isActive, ...health }) => ({
                    ...health,
                    connected: isActive
                }))
            }))
        };
    }
});

/** POST: syncs one calendar of one unit now. */
export const protectedUnitCalendarSyncRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/units/{unitId}/calendar-sync',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose, as in a common listing: the contract is the trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Sync an external calendar of a unit now (owner)',
    description:
        'Runs one sync of the unit with the given provider (default google). A failed sync ' +
        'answers status=error, not 5xx. Requires ACCOMMODATION_OCCUPANCY_MANAGE, ownership and a ' +
        'live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestBody: SyncCalendarBodySchema,
    responseSchema: CalendarSyncResultSchema,
    handler: async (ctx, params, body) => {
        const scope = toUnitScope(params);
        await assertOccupancyManageAccess({
            actor: getActorFromContext(ctx),
            accommodationId: scope.accommodationId
        });
        await requireLiveUnit(scope);
        return syncCalendar({ scope, provider: (body as SyncCalendarBody).provider });
    }
});

/** DELETE: disconnects one calendar of one unit, with or without its future dates. */
export const protectedUnitCalendarDisconnectRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path: '/{id}/units/{unitId}/calendar-sync/{provider}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Disconnect an external calendar of a unit (owner)',
    description:
        'Turns the connection off and revokes its credential where the provider allows it; a ' +
        'failed revocation does not fail the disconnect. With purgeFuture=true the dates that ' +
        'came from that calendar go away from today on; by default they stay. Past dates and ' +
        'the ones blocked by hand always stay. Requires ACCOMMODATION_OCCUPANCY_MANAGE and ' +
        'ownership; no entitlement gate.',
    tags: ['Accommodations'],
    requestParams: { ...UnitHttpParamsSchema.shape, provider: CalendarProviderTokenSchema },
    requestQuery: UnitCalendarDisconnectQuerySchema.shape,
    responseSchema: CalendarDisconnectResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const scope = toUnitScope(params);
        await assertOccupancyManageAccess({
            actor: getActorFromContext(ctx),
            accommodationId: scope.accommodationId
        });
        const { purgeFuture } = query as UnitCalendarDisconnectQuery;
        // It checks the unit itself, under the lock that a running sync also takes.
        const { disconnected } = await disconnectCalendarConnection({
            ...scope,
            provider: OCCUPANCY_SOURCE_BY_PROVIDER[params.provider as CalendarProviderToken],
            purgeFutureFrom: purgeFuture ? getTodayInMarketTimezone() : undefined,
            logger: apiLogger
        });
        return { disconnected };
    }
});
