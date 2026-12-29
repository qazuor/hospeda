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
 * @module routes/accommodation/protected/calendarConnectIcal
 */

import { accommodationCalendarSyncModel } from '@repo/db';
import {
    AccommodationIdSchema,
    type CalendarConnectionResponse,
    CalendarConnectionResponseSchema,
    ConnectIcalBodySchema,
    OccupancySourceEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyManageAccess, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { assertNotOwnExport } from '../../../services/calendar-sync/calendar-feed-digest';
import { getTodayInMarketTimezone } from '../../../services/calendar-sync/date-range';
import { syncAccommodationIcalCalendar } from '../../../services/ical-calendar/ical-calendar-sync.service';
import type { IcalProvider } from '../../../services/ical-calendar/ical-credential.repository';
import { saveIcalConnection } from '../../../services/ical-calendar/ical-credential.repository';
import { fetchAndParseIcsFeed } from '../../../services/ical-calendar/ical-parser';
import { getActorFromContext } from '../../../utils/actor';
import { hideQueryValues } from '../../../utils/hide-query-values';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Maps the public `provider` body token to the internal iCal occupancy source. */
const ICAL_PROVIDER_BY_TOKEN: Record<'airbnb' | 'booking' | 'other', IcalProvider> = {
    airbnb: OccupancySourceEnum.AIRBNB,
    booking: OccupancySourceEnum.BOOKING,
    other: OccupancySourceEnum.OTHER
};

/** `error.reason` when the feed URL could not be retrieved (web translates it). */
const ICAL_FEED_UNREACHABLE_REASON = 'ICAL_FEED_UNREACHABLE';

/** `error.reason` when the URL answered but the body is not iCalendar data. */
const ICAL_FEED_NOT_CALENDAR_REASON = 'ICAL_FEED_NOT_CALENDAR';

/** Hostname of a feed URL, or `undefined` when it does not parse. Never the path/query (secret). */
function safeHostOf(feedUrl: string): string | undefined {
    try {
        return new URL(feedUrl).hostname;
    } catch {
        return undefined;
    }
}

/** Replaces every occurrence of the (secret) feed URL in a message. */
function redactFeedUrl({
    message,
    feedUrl
}: {
    readonly message: string;
    readonly feedUrl: string;
}): string {
    return message.split(feedUrl).join('[redacted-url]');
}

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
        const { provider: providerToken, feedUrl } = body as {
            provider: 'airbnb' | 'booking' | 'other';
            feedUrl: string;
        };

        // Ownership + MANAGE (throws ServiceError NOT_FOUND / FORBIDDEN).
        await assertOccupancyManageAccess({ actor, accommodationId });

        // Before any request: Hospeda must not even fetch its own export (HOS-4085).
        assertNotOwnExport({ feedUrl });

        const provider = ICAL_PROVIDER_BY_TOKEN[providerToken];

        // Probe BEFORE persisting: an unreadable feed never gets saved.
        const fromDate = getTodayInMarketTimezone();
        const probeResult = await fetchAndParseIcsFeed({ feedUrl, fromDate });
        if (!probeResult.ok) {
            // The feed URL is a secret (it embeds a token), so the log carries
            // only the host and a message with every URL occurrence redacted.
            apiLogger.warn(
                {
                    accommodationId,
                    provider,
                    kind: probeResult.kind,
                    feedHost: safeHostOf(feedUrl),
                    error: redactFeedUrl({ message: probeResult.message, feedUrl })
                },
                'calendarConnectIcal: feed probe failed (nothing saved)'
            );
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'We could not read that calendar feed. Double-check the URL and try again.',
                { kind: probeResult.kind },
                probeResult.kind === 'fetch_error'
                    ? ICAL_FEED_UNREACHABLE_REASON
                    : ICAL_FEED_NOT_CALENDAR_REASON
            );
        }

        await saveIcalConnection({
            accommodationId,
            unitId: null,
            provider,
            feedUrl,
            createdById: actor.id
        });

        // Immediate first sync (Fix #5): failure here never fails the
        // connect response — the connection is already saved, and the sync
        // service's own ERROR state + host notification handle it.
        try {
            await syncAccommodationIcalCalendar({ accommodationId, unitId: null, provider });
        } catch (error) {
            apiLogger.warn(
                {
                    accommodationId,
                    provider,
                    error: hideQueryValues({ error }).message
                },
                'calendarConnectIcal: immediate first sync threw unexpectedly (connection still saved)'
            );
        }

        // Re-read after the sync so the response reflects the fresh
        // lastSyncAt / lastSyncStatus, not the just-upserted PENDING row.
        const row = await accommodationCalendarSyncModel.findByAccommodationAndProvider({
            accommodationId,
            unitId: null,
            provider
        });

        if (row === null) {
            // Defensive — saveIcalConnection just upserted this row.
            return { connected: false, status: null };
        }

        return {
            connected: row.isActive,
            status: {
                provider: row.provider,
                externalCalendarId: row.externalCalendarId ?? null,
                lastSyncAt: row.lastSyncAt ?? null,
                lastSyncStatus: row.lastSyncStatus,
                lastErrorMessage: row.lastErrorMessage ?? null,
                isActive: row.isActive
            }
        };
    }
});
