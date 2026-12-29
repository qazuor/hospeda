/**
 * POST /api/v1/protected/accommodations/:id/units/:unitId/calendar-sync/connect-ical (HOS-4088)
 *
 * Connects an iCal feed (Airbnb, Booking or another) to ONE unit of an owned complex or hotel.
 * Same gate and same steps as a common listing (`../calendarConnectIcal.ts`). A unit that is
 * deleted or of another listing answers 404, before the feed is requested.
 *
 * @module routes/accommodation/protected/units/calendarConnectIcal
 */
import {
    CalendarConnectionResponseSchema,
    type ConnectIcalBody,
    ConnectIcalBodySchema,
    UnitHttpParamsSchema,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess } from '@repo/service-core';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { connectIcalFeed } from '../calendarSync.shared';
import { requireLiveUnit, toUnitScope } from './live-unit.shared';

/** Connects the feed and runs its first sync. */
export const protectedUnitCalendarConnectIcalRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/units/{unitId}/calendar-sync/connect-ical',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose, as in a common listing: the contract is the trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Connect an Airbnb/Booking/generic iCal feed to a unit (owner)',
    description:
        'Reads the feed, stores the connection of that unit and runs its first sync; if that sync ' +
        'fails the connection stays. A calendar that already feeds another unit of the owner ' +
        'answers 409 CALENDAR_ALREADY_CONNECTED with the unit and the listing, and one exported ' +
        'by Hospeda 422 CALENDAR_SELF_IMPORT. Requires ACCOMMODATION_OCCUPANCY_MANAGE, ownership ' +
        'and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestBody: ConnectIcalBodySchema,
    responseSchema: CalendarConnectionResponseSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const scope = toUnitScope(params);
        await assertOccupancyManageAccess({ actor, accommodationId: scope.accommodationId });
        await requireLiveUnit(scope);
        return connectIcalFeed({ scope, body: body as ConnectIcalBody, createdById: actor.id });
    }
});
