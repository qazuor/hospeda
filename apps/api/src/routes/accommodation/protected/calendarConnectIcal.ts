/**
 * POST /api/v1/protected/accommodations/:id/calendar-sync/connect-ical
 *
 * Owner self-service: connect an Airbnb/Booking.com/generic iCal feed to an
 * accommodation's occupancy calendar (HOS-162 Phase 3 — Layer D). Unlike
 * Google Calendar there is no OAuth handshake — the host pastes their
 * platform's `.ics` export URL and this single endpoint validates + persists
 * it, playing the combined role `calendarConnectGoogle.ts` + the OAuth
 * callback play together for Google.
 *
 * Gate model (mirrors `calendarConnectGoogle.ts`): ownership +
 * `ACCOMMODATION_OCCUPANCY_MANAGE` are enforced inline via
 * `assertOccupancyManageAccess`; external calendar connections run without
 * the former billing entitlement during the transition.
 * The listing access resolver requires the route capability on the owner.
 *
 * ## Probe-before-save
 *
 * The feed URL is fetched and parsed live (`fetchAndParseIcsFeed`, Phase B)
 * BEFORE anything is persisted. A host who pastes a broken/wrong URL gets an
 * immediate, actionable 400 instead of a silently-dead connection that only
 * surfaces as an error on the next cron run. On success, the probe's parsed
 * rows are discarded (not written here) — `saveIcalConnection` persists only
 * the credential.
 *
 * ## Immediate first sync on connect (HOS-162 judgment-day Fix #5)
 *
 * Unlike Google's OAuth callback (which defers the first reconcile to the
 * cron/manual-sync path), this route triggers a real
 * {@link syncAccommodationIcalCalendar} run immediately after
 * `saveIcalConnection` succeeds, so the host sees their occupancy populated
 * right away instead of waiting up to 6h for the next cron pass. This is
 * awaited so the response can reflect the fresh `lastSyncAt`/
 * `lastSyncStatus` — but a failure of the sync itself (network hiccup, feed
 * became unreadable between the probe and now) must NEVER fail the connect
 * response: the connection is already validly saved, and the sync service's
 * own ERROR state + host notification (`ical-calendar-sync.service.ts`)
 * handle a failed first sync exactly like any later cron failure. Any
 * unexpected throw from the sync call itself (not its own typed error
 * result — that never throws) is caught and logged, never propagated.
 *
 * Everything after the access check lives in `calendarSync.shared.ts`, shared with the units.
 *
 * @module routes/accommodation/protected/calendarConnectIcal
 */

import {
    AccommodationIdSchema,
    type CalendarConnectionResponse,
    CalendarConnectionResponseSchema,
    type ConnectIcalBody,
    ConnectIcalBodySchema,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { connectIcalFeed } from './calendarSync.shared';

/**
 * POST /api/v1/protected/accommodations/:id/calendar-sync/connect-ical
 *
 * Validates the feed is readable, then persists the connection. Requires
 * ownership + `ACCOMMODATION_OCCUPANCY_MANAGE` and a live
 * `CAN_SYNC_EXTERNAL_CALENDAR` entitlement.
 */
export const protectedCalendarConnectIcalRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/calendar-sync/connect-ical',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose (HOS-1809): the route's contract is the `externalSync`
        // trait key ALONE, exactly what the literal capability asked before. A
        // `write` intent would also demand the section key and change the
        // entitlement answered to an owner who lacks both.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Connect an Airbnb/Booking/generic iCal feed (owner)',
    description:
        'Validates the supplied .ics feed URL by fetching and parsing it live, persists the ' +
        'connection, and triggers an immediate first sync so occupancy appears right away. A ' +
        'failed first sync is swallowed (the connection stays saved and the 6-hourly cron retries). ' +
        'Requires ACCOMMODATION_OCCUPANCY_MANAGE, ownership, and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    requestBody: ConnectIcalBodySchema,
    responseSchema: CalendarConnectionResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ): Promise<CalendarConnectionResponse> => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;

        // Ownership + MANAGE (throws ServiceError NOT_FOUND / FORBIDDEN). A multi-unit listing
        // answers UNIT_REQUIRED: its calendars are connected per unit (HOS-4088).
        await assertOccupancyManageAccess({ actor, accommodationId, withoutUnit: true });

        return connectIcalFeed({
            scope: { accommodationId, unitId: null },
            body: body as ConnectIcalBody,
            createdById: actor.id
        });
    }
});
