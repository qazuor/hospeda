/**
 * What the calendar routes of a common listing and those of a unit share (HOS-4088): the
 * providers, connecting an iCal feed and syncing by hand. Each route keeps its own gate and
 * checks the listing, and the unit if there is one, before calling these.
 *
 * @module routes/accommodation/protected/calendarSync.shared
 */
import { accommodationCalendarSyncModel } from '@repo/db';
import {
    type CalendarConnectionResponse,
    type CalendarProviderToken,
    type CalendarSyncResult,
    type ConnectIcalBody,
    OccupancySourceEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { assertNotOwnExport } from '../../../services/calendar-sync/calendar-feed-digest';
import { getTodayInMarketTimezone } from '../../../services/calendar-sync/date-range';
import { syncAccommodationCalendar } from '../../../services/google-calendar/google-calendar-sync.service';
import { syncAccommodationIcalCalendar } from '../../../services/ical-calendar/ical-calendar-sync.service';
import { saveIcalConnection } from '../../../services/ical-calendar/ical-credential.repository';
import { fetchAndParseIcsFeed } from '../../../services/ical-calendar/ical-parser';
import { redactFeedUrl } from '../../../services/ical-calendar/redact-feed-url';
import { hideQueryValues } from '../../../utils/hide-query-values';
import { apiLogger } from '../../../utils/logger';

/** Maps the public provider token of a path or body to the internal occupancy source. */
export const OCCUPANCY_SOURCE_BY_PROVIDER = {
    google: OccupancySourceEnum.GOOGLE_CALENDAR,
    airbnb: OccupancySourceEnum.AIRBNB,
    booking: OccupancySourceEnum.BOOKING,
    other: OccupancySourceEnum.OTHER
} as const satisfies Record<CalendarProviderToken, OccupancySourceEnum>;

/** Default provider when the request body omits `provider` — preserves the pre-Phase-3 contract. */
const DEFAULT_PROVIDER: CalendarProviderToken = 'google';

/** `error.reason` when the feed URL could not be retrieved (web translates it). */
const ICAL_FEED_UNREACHABLE_REASON = 'ICAL_FEED_UNREACHABLE';

/** `error.reason` when the URL answered but the body is not iCalendar data. */
const ICAL_FEED_NOT_CALENDAR_REASON = 'ICAL_FEED_NOT_CALENDAR';

/** Whose calendar it is: one unit, or a common listing (`unitId: null`). */
export interface CalendarOwnerScope {
    readonly accommodationId: string;
    readonly unitId: string | null;
}

/** Hostname of a feed URL, or `undefined` when it does not parse. Never the path/query (secret). */
function safeHostOf(feedUrl: string): string | undefined {
    try {
        return new URL(feedUrl).hostname;
    } catch {
        return undefined;
    }
}

/**
 * Connects an iCal feed: refuses Hospeda's own export, probes the feed, saves the connection and
 * runs its first sync. If that sync fails, the connection stays and says so in its state.
 *
 * @param input.scope - The unit or common listing, already authorized.
 * @param input.body - The provider and the feed URL, which MUST NOT be logged.
 * @param input.createdById - Who connects it.
 * @returns The state of the connection, without the URL.
 * @throws {ServiceError} `CALENDAR_SELF_IMPORT` (422), `CALENDAR_ALREADY_CONNECTED` (409),
 *   `VALIDATION_ERROR` (400) when the feed cannot be read, or `NOT_FOUND` when the unit was
 *   deleted meanwhile.
 */
export async function connectIcalFeed({
    scope,
    body: { provider: providerToken, feedUrl },
    createdById
}: {
    readonly scope: CalendarOwnerScope;
    readonly body: ConnectIcalBody;
    readonly createdById: string;
}): Promise<CalendarConnectionResponse> {
    // Before any request: Hospeda must not even fetch its own export (HOS-4085).
    assertNotOwnExport({ feedUrl });

    const connection = { ...scope, provider: OCCUPANCY_SOURCE_BY_PROVIDER[providerToken] };

    // Probe BEFORE persisting: an unreadable feed never gets saved.
    const probeResult = await fetchAndParseIcsFeed({
        feedUrl,
        fromDate: getTodayInMarketTimezone()
    });
    if (!probeResult.ok) {
        // The feed URL is a secret (it embeds a token), so the log carries
        // only the host and a message with every URL occurrence redacted.
        apiLogger.warn(
            {
                ...connection,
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

    await saveIcalConnection({ ...connection, feedUrl, createdById });

    // Immediate first sync (Fix #5): failure here never fails the
    // connect response — the connection is already saved, and the sync
    // service's own ERROR state + host notification handle it.
    try {
        await syncAccommodationIcalCalendar(connection);
    } catch (error) {
        apiLogger.warn(
            { ...connection, error: hideQueryValues({ error }).message },
            'calendarConnectIcal: immediate first sync threw unexpectedly (connection still saved)'
        );
    }

    // Re-read after the sync so the response reflects the fresh
    // lastSyncAt / lastSyncStatus, not the just-upserted PENDING row.
    const row = await accommodationCalendarSyncModel.findByAccommodationAndProvider(connection);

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

/**
 * Runs one sync of a unit or common listing with one provider. A failed sync is an answer
 * (`status: 'error'`), not an exception.
 *
 * @param input.scope - The unit or common listing, already authorized.
 * @param input.provider - The provider; Google when omitted.
 */
export async function syncCalendar({
    scope,
    provider = DEFAULT_PROVIDER
}: {
    readonly scope: CalendarOwnerScope;
    readonly provider?: CalendarProviderToken;
}): Promise<CalendarSyncResult> {
    if (provider === 'google') return await syncAccommodationCalendar(scope);
    return await syncAccommodationIcalCalendar({
        ...scope,
        provider: OCCUPANCY_SOURCE_BY_PROVIDER[provider]
    });
}
