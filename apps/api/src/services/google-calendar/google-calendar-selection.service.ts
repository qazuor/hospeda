/**
 * Google Calendar selection service (HOS-3112).
 *
 * Lets a host choose WHICH calendar of their Google account feeds an
 * accommodation's occupancy calendar. Until HOS-3112 the connection always read
 * `primary`, so a host who kept bookings in another calendar got a sync that
 * "succeeded" with zero events and nobody noticed.
 *
 * Three operations, none of which throws for operational failures (the route
 * maps the discriminated result to the API error contract):
 *
 * - {@link listGoogleCalendars} — the account's calendars + which one is synced.
 * - {@link selectGoogleCalendar} — change the synced calendar. The occupancy
 *   rows written from the previous calendar are removed ENTIRELY (past and
 *   future) before the new calendar syncs, so nothing of the old one survives.
 * - {@link describeGoogleConnection} — read-side extras for the status route:
 *   the calendar's display name and the "found no reservations" signal.
 *
 * @module services/google-calendar/google-calendar-selection.service
 */

import { accommodationCalendarSyncModel, accommodationOccupancyModel } from '@repo/db';
import {
    type AccommodationCalendarSync,
    type CalendarEventScopeEnum,
    type CalendarSyncResult,
    CalendarSyncStatusEnum,
    type GoogleCalendarOption,
    OccupancySourceEnum
} from '@repo/schemas';
import { hideQueryValues } from '../../utils/hide-query-values.js';
import { apiLogger } from '../../utils/logger.js';
import { saveUnlessConnected } from '../calendar-sync/calendar-duplicate-check.js';
import { buildGoogleFeedDigest } from '../calendar-sync/calendar-feed-digest.js';
import {
    GoogleCalendarApiError,
    getCalendarListEntry,
    listCalendars
} from './google-calendar-client.js';
import { getGoogleCredential } from './google-calendar-credential.repository.js';
import { syncAccommodationCalendar } from './google-calendar-sync.service.js';
import { getValidGoogleToken } from './google-token.service.js';

const PROVIDER = OccupancySourceEnum.GOOGLE_CALENDAR;

/**
 * Ceiling for the calendar-name lookup done on every status read. The status
 * route is hit on each panel load, so a slow Google must degrade to "no name",
 * never to a slow or failed status.
 */
const NAME_LOOKUP_DEADLINE_MS = 3_000;

/** Resolves `fallback` when `work` has not settled within `ms`. */
const withDeadline = async <T>(work: Promise<T>, ms: number, fallback: T): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
    });
    try {
        return await Promise.race([work, deadline]);
    } finally {
        clearTimeout(timer);
    }
};

/** The alias stored by connections made before the picker existed. */
export const PRIMARY_CALENDAR_ALIAS = 'primary';

/** Lower bound that makes `replaceFutureSyncOccupancy` clear EVERY row of a source. */
export const ALL_TIME_FROM_DATE = '0001-01-01';

/** Failure shared by the operations that talk to Google. */
export type GoogleSelectionFailure =
    | { readonly status: 'not_connected' }
    | { readonly status: 'upstream_error'; readonly message: string };

/** Result of {@link listGoogleCalendars}. */
export type ListGoogleCalendarsResult =
    | {
          readonly status: 'ok';
          readonly calendars: readonly GoogleCalendarOption[];
          readonly selectedCalendarId: string | null;
          /** A calendar is stored but the account no longer lists it (HOS-4604). */
          readonly storedCalendarMissing: boolean;
      }
    | GoogleSelectionFailure;

/** Result of {@link selectGoogleCalendar}. */
export type SelectGoogleCalendarResult =
    | {
          readonly status: 'ok';
          readonly calendarId: string;
          readonly calendarName: string;
          readonly sync: CalendarSyncResult;
      }
    | { readonly status: 'invalid_calendar' }
    | GoogleSelectionFailure;

/**
 * Resolves the stored calendar id to a real id from the account's list: the
 * legacy `primary` alias maps to the primary calendar's id.
 */
const resolveSelectedId = (
    stored: string | null,
    calendars: readonly GoogleCalendarOption[]
): string | null => {
    if (stored === null) {
        return null;
    }
    if (stored === PRIMARY_CALENDAR_ALIAS) {
        return calendars.find((c) => c.primary)?.id ?? null;
    }
    return calendars.some((c) => c.id === stored) ? stored : null;
};

/**
 * Reads the active connection of a unit, or of a common listing (`unitId: null`), or `null`
 * when not connected. The rest of the operation uses the `connectionId` of the credential.
 */
const loadActiveConnection = async (scope: {
    readonly accommodationId: string;
    readonly unitId: string | null;
}) => {
    const credential = await getGoogleCredential(scope);
    if (credential === null || !credential.isActive) {
        return null;
    }
    return credential;
};

/**
 * Lists the calendars of the connected Google account and which one is synced.
 *
 * @param params.accommodationId - The accommodation whose connection to read.
 * @param params.unitId - The unit of the connection, or `null` for a common listing.
 * @returns The calendars, or a failure (`not_connected`, `upstream_error`).
 */
export const listGoogleCalendars = async (params: {
    accommodationId: string;
    unitId: string | null;
}): Promise<ListGoogleCalendarsResult> => {
    const credential = await loadActiveConnection(params);
    if (credential === null) {
        return { status: 'not_connected' };
    }
    try {
        const accessToken = await getValidGoogleToken({ connectionId: credential.connectionId });
        const calendars = await listCalendars({ accessToken });
        const selectedCalendarId = resolveSelectedId(credential.externalCalendarId, calendars);
        return {
            status: 'ok',
            calendars,
            selectedCalendarId,
            storedCalendarMissing:
                credential.externalCalendarId !== null && selectedCalendarId === null
        };
    } catch (error) {
        return {
            status: 'upstream_error',
            message: hideQueryValues({ error }).message
        };
    }
};

/**
 * Changes the calendar an accommodation syncs and re-syncs it.
 *
 * The chosen id must belong to the account's own calendar list: it is looked up
 * server-side, never trusted from the client. When the calendar really changes,
 * every `GOOGLE_CALENDAR` occupancy row of the accommodation is deleted before
 * the new sync runs, so a failed or empty new sync cannot leave the old
 * calendar's days blocked. `MANUAL` and other providers' rows are untouched.
 *
 * @param params.accommodationId - The accommodation whose connection changes.
 * @param params.unitId - The unit of the connection, or `null` for a common listing.
 * @param params.calendarId - The id of one of the account's calendars.
 * @param params.eventScope - Which events block days (HOS-4604); omit to keep
 * the stored choice.
 * @returns The new selection plus the sync result, or a failure.
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` (409) when that calendar already feeds
 *   another unit of the owner; the previous selection stays as it was (HOS-4085).
 */
export const selectGoogleCalendar = async (params: {
    accommodationId: string;
    unitId: string | null;
    calendarId: string;
    eventScope?: CalendarEventScopeEnum;
}): Promise<SelectGoogleCalendarResult> => {
    const { accommodationId, unitId, calendarId, eventScope } = params;
    const credential = await loadActiveConnection({ accommodationId, unitId });
    if (credential === null) {
        return { status: 'not_connected' };
    }

    let calendars: GoogleCalendarOption[];
    try {
        const accessToken = await getValidGoogleToken({ connectionId: credential.connectionId });
        calendars = await listCalendars({ accessToken });
    } catch (error) {
        return {
            status: 'upstream_error',
            message: hideQueryValues({ error }).message
        };
    }

    const chosen = calendars.find((c) => c.id === calendarId);
    if (chosen === undefined) {
        return { status: 'invalid_calendar' };
    }

    const currentId = resolveSelectedId(credential.externalCalendarId, calendars);
    const unchanged = currentId === chosen.id;

    const feedDigest = buildGoogleFeedDigest({ calendarId: chosen.id });
    const saved = await saveUnlessConnected({
        scope: { accommodationId, unitId, provider: PROVIDER },
        feedDigest,
        save: (tx) =>
            accommodationCalendarSyncModel.updateExternalCalendarId(
                {
                    connectionId: credential.connectionId,
                    externalCalendarId: chosen.id,
                    externalCalendarName: Array.from(chosen.name).slice(0, 255).join(''),
                    feedDigest,
                    ...(eventScope === undefined ? {} : { eventScope }),
                    ...(unitId === null ? {} : { credentialMark: credential.credentialMark })
                },
                tx
            )
    });
    // The owner disconnected the unit, or reconnected it with another account, meanwhile.
    if (unitId !== null && saved === null) return { status: 'not_connected' };

    if (!unchanged) {
        await accommodationOccupancyModel.replaceFutureSyncOccupancy({
            accommodationId,
            unitId,
            source: PROVIDER,
            fromDate: ALL_TIME_FROM_DATE,
            rows: [],
            createdById: credential.createdById
        });
    }

    const sync = await syncAccommodationCalendar({ accommodationId, unitId });
    return { status: 'ok', calendarId: chosen.id, calendarName: chosen.name, sync };
};

/**
 * Decides which calendar a RECONNECT keeps (HOS-3112).
 *
 * A reconnect may be done with a DIFFERENT Google account than the first
 * connect; the stored calendar id then belongs to someone else's account. The
 * stored id is kept only when the new token's calendar list contains it.
 * Otherwise the connection falls back to `primary` and every
 * `GOOGLE_CALENDAR` occupancy row of the listing is deleted, because those rows
 * came from a calendar this connection can no longer read.
 *
 * When the list cannot be read (Google down) the stored id is kept and nothing
 * is deleted: deleting history on a network blip would be permanent.
 *
 * @param params.accommodationId - The accommodation being reconnected.
 * @param params.unitId - The unit being reconnected, or `null` for a common listing.
 * @param params.accessToken - The access token of the NEW connection.
 * @param params.existingCalendarId - The id stored before the reconnect, if any.
 * @param params.createdById - The host attributed to the purge write.
 * @returns The calendar id to store for the reconnected connection.
 */
export const resolveReconnectCalendarId = async (params: {
    accommodationId: string;
    unitId: string | null;
    accessToken: string;
    existingCalendarId: string | null;
    createdById: string;
}): Promise<string> => {
    const { accommodationId, unitId, accessToken, existingCalendarId, createdById } = params;
    if (existingCalendarId === null || existingCalendarId === PRIMARY_CALENDAR_ALIAS) {
        return PRIMARY_CALENDAR_ALIAS;
    }
    let calendars: GoogleCalendarOption[];
    try {
        calendars = await listCalendars({ accessToken });
    } catch {
        return existingCalendarId;
    }
    if (calendars.some((c) => c.id === existingCalendarId)) {
        return existingCalendarId;
    }
    await accommodationOccupancyModel.replaceFutureSyncOccupancy({
        accommodationId,
        unitId,
        source: PROVIDER,
        fromDate: ALL_TIME_FROM_DATE,
        rows: [],
        createdById
    });
    return PRIMARY_CALENDAR_ALIAS;
};

/** Extras the status route adds to a Google connection row. */
export interface GoogleConnectionDescription {
    /** The stored calendar id (`primary` alias included), or `null`. */
    readonly externalCalendarId: string | null;
    /** Display name of that calendar, or `null` when Google could not be asked. */
    readonly externalCalendarName: string | null;
    /** `true` when the last sync succeeded and left no occupancy row from this calendar. */
    readonly noOccupancyFound: boolean;
    /** Present when the owner has not chosen a calendar yet, so nothing is read (HOS-4098). */
    readonly needsCalendarSelection?: true;
    /** Which events of that calendar block days (HOS-4604). */
    readonly eventScope: CalendarEventScopeEnum;
    /** `true` when access was lost and only a reconnect fixes it (HOS-4604). */
    readonly requiresReconnect: boolean;
}

/** Google's generated calendar ids, which are never shown to a host as a name. */
const INTERNAL_CALENDAR_ID_PATTERN = /@[\w.-]*calendar\.google\.com$/;

/** A name fit to show, or `null` when there is none or it is an internal id. */
const toDisplayName = (name: string | null | undefined): string | null =>
    name && !INTERNAL_CALENDAR_ID_PATTERN.test(name) ? name : null;

/**
 * Describes an active Google connection for the status read: which calendar it
 * reads (name best-effort) and whether the last successful sync found nothing.
 *
 * Never throws: a Google or token failure only falls back to the stored name,
 * or `null` when there is none.
 *
 * @param params.accommodationId - The accommodation.
 * @param params.unitId - The unit of the connection, or `null` for a common listing.
 * @param params.connectionId - The connection to describe.
 * @param params.lastSyncStatus - The connection's last sync outcome.
 * @param params.lastSyncAt - When the last sync ran, if ever.
 * @param params.externalCalendarId - The stored calendar id.
 * @param params.storedCalendarName - The last name seen for it, if any.
 * @param params.eventScope - The stored event scope.
 * @param params.lastErrorKind - The kind of the last failure, if any.
 */
export const describeGoogleConnection = async (params: {
    accommodationId: string;
    unitId: string | null;
    connectionId: string;
    lastSyncStatus: CalendarSyncStatusEnum;
    lastSyncAt: Date | null;
    externalCalendarId: string | null;
    storedCalendarName: string | null;
    eventScope: CalendarEventScopeEnum;
    lastErrorKind: AccommodationCalendarSync['lastErrorKind'];
}): Promise<GoogleConnectionDescription> => {
    const {
        accommodationId,
        unitId,
        connectionId,
        lastSyncStatus,
        lastSyncAt,
        externalCalendarId
    } = params;

    let externalCalendarName: string | null = null;
    if (externalCalendarId !== null) {
        const lookup = (async (): Promise<string | null> => {
            const accessToken = await getValidGoogleToken({ connectionId });
            const entry = await getCalendarListEntry({
                accessToken,
                calendarId: externalCalendarId,
                timeoutMs: NAME_LOOKUP_DEADLINE_MS
            });
            return entry?.name ?? null;
        })().catch((error: unknown) => {
            if (!(error instanceof GoogleCalendarApiError)) {
                apiLogger.debug(
                    { accommodationId },
                    'google-calendar-selection: calendar name lookup failed'
                );
            }
            return null;
        });
        externalCalendarName = await withDeadline(lookup, NAME_LOOKUP_DEADLINE_MS, null);
    }

    let noOccupancyFound = false;
    if (lastSyncStatus === CalendarSyncStatusEnum.OK && lastSyncAt !== null) {
        const rows = await accommodationOccupancyModel.findByAccommodation({ accommodationId });
        noOccupancyFound = !rows.some((row) => row.unitId === unitId && row.source === PROVIDER);
    }

    return {
        externalCalendarId,
        externalCalendarName:
            toDisplayName(externalCalendarName) ?? toDisplayName(params.storedCalendarName),
        noOccupancyFound,
        eventScope: params.eventScope,
        requiresReconnect:
            lastSyncStatus === CalendarSyncStatusEnum.ERROR && params.lastErrorKind === 'terminal',
        ...(externalCalendarId === null ? { needsCalendarSelection: true } : {})
    };
};
