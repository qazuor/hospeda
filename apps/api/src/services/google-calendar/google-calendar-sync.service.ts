/**
 * Google Calendar occupancy sync service (HOS-157 Phase 2 — Layer 3).
 *
 * Orchestrates one sync run for a single accommodation's Google Calendar
 * connection as a DECLARATIVE full-window reconcile:
 *
 * 1. Fetch ALL live events from the first of the current month forward (a
 *    bounded full fetch — no incremental syncToken). Past days are imported too
 *    (HOS-3115) but append-only: only rows from today forward are ever replaced.
 * 2. Compute the DESIRED set of blocked dates: map every non-cancelled event to
 *    the dates it occupies and collapse them to one entry per date (first event
 *    to cover a date wins its provenance).
 * 3. Atomically REPLACE all future `source = GOOGLE_CALENDAR` occupancy rows
 *    with that desired set via a single transaction — WITHOUT ever touching
 *    `MANUAL` rows (the model primitive is `source`-scoped and inserts with
 *    `ON CONFLICT DO NOTHING`, so MANUAL wins any shared date).
 *
 * ## Why declarative (and why incremental syncToken was dropped)
 *
 * The `accommodation_occupancy` table has a UNIQUE index on
 * `(accommodationId, date)` ONLY — there is at most one row per day regardless
 * of source. Correct overlap handling under that model is impossible per-event:
 * two overlapping events sharing a date, one of which is deleted, must leave the
 * day blocked as long as EITHER is still live. Reconciling by DATE from the full
 * live event set is the only way to get that right. The prior per-event
 * imperative reconcile (delete-by-external-event-id) could free a date another
 * live event still covered → double-booking; it also silently deleted past
 * occupancy and did N+1 DB round trips.
 *
 * Incremental syncToken sync is therefore intentionally NOT used: correctly
 * recomputing the desired date set requires the full event set anyway, and a
 * bounded full fetch every ~6h is cheap at this scale. The `syncToken` column is
 * no longer read or written by this service.
 *
 * ## Event → dates mapping (the "≥1 day" rule)
 *
 * An event occupies the half-open date range `[startDate, endDate)`:
 * - All-day events expose `start.date` / `end.date`, where Google's `end.date`
 *   is already EXCLUSIVE — so a Jul-10→Jul-12 all-day event blocks Jul-10 and
 *   Jul-11, leaving the checkout day (Jul-12) free. This matches the hotel
 *   "checkout day is free" semantics the occupancy search filter uses.
 * - Timed events expose `start.dateTime` / `end.dateTime` (RFC3339). The
 *   Calendar API is asked to return these normalized to {@link SYNC_RESPONSE_TIMEZONE}
 *   (the AR market zone), so the wall-clock date is deterministically the
 *   `YYYY-MM-DD` prefix regardless of the calendar's own zone; the end date is
 *   likewise treated as an EXCLUSIVE checkout day.
 *
 * The half-open range naturally implements the spec's "events ≥1 day →
 * occupancy" rule: a same-day timed event has `startDate == endDate`, yielding
 * an EMPTY range, so it creates no occupancy. No separate duration branch is
 * needed.
 *
 * ## Failure handling
 *
 * This service never throws for operational failures — it records the outcome
 * on the connection's sync-state columns (`lastSyncStatus` OK/ERROR,
 * `lastErrorMessage`, `lastSyncAt`) and returns a discriminated
 * {@link CalendarSyncResult}. That keeps the cron loop (Layer 4) simple: it
 * calls this per active connection and moves on. A `401`/`403` from the Calendar
 * API usually means the host revoked the grant at Google — classified `terminal`
 * and recorded as ERROR so the host UI can prompt a reconnect. A `403` caused by
 * a usage limit or by our own configuration is not (HOS-4604, see
 * `google-calendar-failure-kind.ts`).
 *
 * ## Which events count (HOS-4604)
 *
 * The connection row's `eventScope` decides whether entries marked «Available»
 * block days, and the write is abandoned if the host changed it mid-run.
 *
 * ## A late run writes nothing (HOS-4102)
 *
 * Every write requires the connection to be active with the credential, calendar and scope this
 * run read, and no run that began later to have ended. Otherwise the run is `skipped`.
 *
 * @module services/google-calendar/google-calendar-sync.service
 */

import {
    accommodationCalendarSyncModel,
    accommodationOccupancyModel,
    type CredentialMark,
    fillProviderAccountDigest,
    getDb
} from '@repo/db';
import {
    type CalendarEventScopeEnum,
    CalendarSyncStatusEnum,
    OccupancySourceEnum
} from '@repo/schemas';
import { addCalendarMonths } from '@repo/utils';
import { hideQueryValues } from '../../utils/hide-query-values.js';
import { apiLogger } from '../../utils/logger.js';
import { completeFeedDigest } from '../calendar-sync/calendar-duplicate-check.js';
import { buildGoogleFeedDigest } from '../calendar-sync/calendar-feed-digest.js';
import {
    enumerateHalfOpenDates,
    getMonthStartInMarketTimezone,
    getTodayInMarketTimezone,
    isImportableDate,
    MARKET_TIMEZONE,
    MAX_EVENT_DAYS,
    markerToDate
} from '../calendar-sync/date-range.js';
import { buildProviderAccountDigest } from '../calendar-sync/provider-account-digest.js';
import {
    GoogleCalendarApiError,
    type GoogleCalendarEvent,
    getCalendarListEntry,
    listEvents
} from './google-calendar-client.js';
import { getGoogleCredential } from './google-calendar-credential.repository.js';
import { classifyCalendarApiFailure } from './google-calendar-failure-kind.js';
import { classifyOccupancyEvent } from './google-calendar-occupancy-filter.js';
import { GoogleTokenRefreshError } from './google-token.errors.js';
import { type GoogleAccess, getValidGoogleAccess } from './google-token.service.js';

/** The provider value for every Google Calendar row. */
const PROVIDER = OccupancySourceEnum.GOOGLE_CALENDAR;

/**
 * IANA timezone requested from the Calendar API so every timed event's
 * `dateTime` is returned normalized to the Argentine market zone. This makes
 * the date a timed event maps to DETERMINISTIC (the `YYYY-MM-DD` prefix is
 * always the AR wall-clock date), regardless of the connected calendar's own
 * default zone. All-day events carry pure `date` values and are unaffected.
 *
 * Hardcoded because the platform targets the AR market (Litoral) and
 * accommodations carry no per-property timezone. Revisit (env var or a
 * per-accommodation zone) only if non-AR accommodations are onboarded.
 *
 * Aliases the shared {@link MARKET_TIMEZONE} (`../calendar-sync/date-range.js`)
 * under this module's own established name — every existing reference below
 * stays valid, and the value can never drift from the one `getTodayInMarketTimezone`
 * uses for `fromDate`.
 */
const SYNC_RESPONSE_TIMEZONE = MARKET_TIMEZONE;

/**
 * How far forward the reconcile window reaches, in months.
 *
 * The fetch used to be unbounded on the upper side. Combined with
 * `singleEvents=true`, that made Google expand a yearly recurrence for the
 * whole life of its rule: five contact birthdays became 302 blocked days
 * reaching **2056** on two production accommodations (H-131).
 *
 * 24 months is chosen from the range the finding recommends (12–24). The
 * generous end is deliberate: the window has to be wider than any booking a
 * host would realistically hold, because truncating a real reservation is the
 * worse of the two failures. Nothing depends on the exact number — a booking
 * beyond the horizon simply gets imported by a later run as the window slides.
 */
const SYNC_WINDOW_MONTHS = 24;

/**
 * Outcome of a single {@link syncAccommodationCalendar} run.
 */
export type CalendarSyncResult =
    | {
          readonly status: 'ok';
          /** Number of calendar events examined this run. */
          readonly eventsProcessed: number;
          /**
           * How many live events were skipped as non-occupying (birthdays and
           * other Google-synthesised or `transparent` entries). Cancelled
           * events are not counted — they were never candidates. Surfaced so a
           * host reporting "my calendar blocks nothing" can be answered from
           * the sync result instead of by guessing (H-131).
           */
          readonly eventsExcluded: number;
          /** Number of occupancy rows inserted this run. */
          readonly datesUpserted: number;
          /** Number of occupancy rows removed this run (replaced future rows). */
          readonly datesRemoved: number;
          /** Whether this run was a full sync (always `true` — see module doc). */
          readonly fullSync: boolean;
      }
    | {
          readonly status: 'skipped';
          /** Why the run was skipped (no connection / inactive / no calendar id). */
          readonly reason: string;
      }
    | {
          readonly status: 'error';
          /** Classifies the failure for the caller (retryable vs actionable). */
          readonly kind: 'terminal' | 'transient' | 'api' | 'unknown';
          /** Human-readable failure detail (also stored on the connection). */
          readonly message: string;
      };

/**
 * Maps a non-cancelled event to the set of dates it occupies. Returns an empty
 * array when the event has no usable start/end or is shorter than one day.
 *
 * Uses the shared provider-agnostic {@link markerToDate} /
 * {@link enumerateHalfOpenDates} helpers (`../calendar-sync/date-range.js`) —
 * `event.start`/`event.end` structurally satisfy `DateOrDateTimeMarker`. The
 * `YYYY-MM-DD` extraction from a timed marker's `dateTime` prefix is
 * deterministic here specifically because {@link SYNC_RESPONSE_TIMEZONE} is
 * requested from the Calendar API (Google normalizes timed events to that
 * zone at the API layer).
 *
 * Emits a WARN when the event's date range hits {@link MAX_EVENT_DAYS} — a
 * pathological span whose occupancy is truncated at the cap.
 *
 * @param event - A Google Calendar event.
 * @param accommodationId - The accommodation being synced (for cap-hit logging).
 * @returns The `YYYY-MM-DD` dates the event blocks.
 */
const mapEventToDates = (event: GoogleCalendarEvent, accommodationId?: string): string[] => {
    const startDate = markerToDate(event.start);
    const endDate = markerToDate(event.end);
    if (startDate === undefined || endDate === undefined) {
        return [];
    }
    const dates = enumerateHalfOpenDates(startDate, endDate);
    if (dates.length === MAX_EVENT_DAYS) {
        apiLogger.warn(
            {
                ...(accommodationId === undefined ? {} : { accommodationId }),
                externalEventId: event.id,
                cappedAt: MAX_EVENT_DAYS
            },
            'google-calendar-sync: event date range hit the cap; occupancy truncated'
        );
    }
    return dates;
};

/**
 * One page-following FULL fetch of all events for a calendar from `timeMin`
 * forward, accumulating items across pages.
 *
 * @param params.accessToken - A valid Google access token.
 * @param params.calendarId - The calendar to read.
 * @param params.timeMin - Full-sync lower bound (RFC3339).
 * @returns All events fetched across every page.
 * @throws {GoogleCalendarApiError} On any non-2xx response.
 */
const fetchAllPages = async (params: {
    accessToken: string;
    calendarId: string;
    timeMin: string;
    timeMax: string;
    signal: AbortSignal | undefined;
}): Promise<{ events: GoogleCalendarEvent[]; calendarName: string | undefined }> => {
    const { accessToken, calendarId, timeMin, timeMax, signal } = params;
    const events: GoogleCalendarEvent[] = [];
    let pageToken: string | undefined;
    let calendarName: string | undefined;

    do {
        const page = await listEvents({
            accessToken,
            calendarId,
            timeZone: SYNC_RESPONSE_TIMEZONE,
            timeMin,
            timeMax,
            ...(signal === undefined ? {} : { signal }),
            ...(pageToken === undefined ? {} : { pageToken })
        });
        events.push(...page.items);
        calendarName = page.summary?.trim() || calendarName;
        pageToken = page.nextPageToken;
    } while (pageToken !== undefined);

    return { events, calendarName };
};

/** The connection a run works on, with its listing for the logs. */
interface ConnectionRef {
    readonly accommodationId: string;
    readonly connectionId: string;
}

/** What a run read: its outcome is recorded only while the connection is still that. */
interface RunSource {
    readonly credentialMark: CredentialMark;
    readonly onlyIfCalendarId: string;
    readonly onlyIfEventScope: CalendarEventScopeEnum;
    /** When the run began. */
    readonly lastSyncAt: Date;
}

/** The outcome of a run whose credential the host replaced or closed meanwhile (HOS-4082). */
const DISCARDED = { status: 'skipped', reason: 'credential-changed' } as const;

/**
 * Records a failed sync on the connection's sync-state columns and returns the
 * matching error result, or {@link DISCARDED} when the connection is no longer what the run
 * read. Never throws.
 *
 * @param connection - The connection whose sync failed.
 * @param source - What the run read.
 * @param kind - Failure classification for the caller.
 * @param message - Human-readable failure detail.
 * @returns The {@link CalendarSyncResult} of the run.
 */
const recordFailure = async (
    connection: ConnectionRef,
    source: RunSource,
    kind: 'terminal' | 'transient' | 'api' | 'unknown',
    message: string
): Promise<CalendarSyncResult> => {
    try {
        const row = await accommodationCalendarSyncModel.updateSyncState({
            ...source,
            connectionId: connection.connectionId,
            lastSyncStatus: CalendarSyncStatusEnum.ERROR,
            lastErrorMessage: message,
            lastErrorKind: kind
        });
        if (row === null) return DISCARDED;
    } catch (persistError) {
        apiLogger.error(
            {
                ...connection,
                error: hideQueryValues({ error: persistError }).message
            },
            'google-calendar-sync: failed to persist ERROR sync state'
        );
    }
    return { status: 'error', kind, message };
};

/**
 * Digest of the calendar a connection reads. The `primary` alias names a different calendar
 * in each account, so it is resolved to its real id first (HOS-4085).
 *
 * @returns The digest, or `null` when Google does not know the calendar.
 */
const resolveGoogleDigest = async (input: {
    readonly accessToken: string;
    readonly calendarId: string;
    readonly signal?: AbortSignal;
}): Promise<string | null> => {
    if (input.calendarId !== 'primary') return buildGoogleFeedDigest(input);
    const entry = await getCalendarListEntry(input);
    return entry === null ? null : buildGoogleFeedDigest({ calendarId: entry.id });
};

/**
 * Completes the account digest of a connection that has none yet (HOS-4082).
 *
 * The account is identified by the id of its main calendar, read with the permissions the
 * sync already holds. A failure never fails the sync: the next run retries.
 *
 * @param input.accessToken - A valid Google access token.
 * @param input.connection - The connection whose account digest to store.
 * @param input.credentialMark - The credential of that token: if the host reconnects with
 * another account meanwhile, the digest of the old one is not stored.
 */
const completeProviderAccountDigest = async (input: {
    readonly accessToken: string;
    readonly connection: ConnectionRef;
    readonly credentialMark: CredentialMark;
    readonly signal?: AbortSignal;
}): Promise<void> => {
    try {
        const entry = await getCalendarListEntry({
            accessToken: input.accessToken,
            calendarId: 'primary',
            ...(input.signal === undefined ? {} : { signal: input.signal })
        });
        if (entry === null) return;
        await fillProviderAccountDigest({
            db: getDb(),
            connectionId: input.connection.connectionId,
            credentialMark: input.credentialMark,
            providerAccountDigest: buildProviderAccountDigest({ primaryCalendarId: entry.id })
        });
    } catch (error) {
        apiLogger.warn(
            {
                ...input.connection,
                error: hideQueryValues({ error }).message
            },
            'google-calendar-sync: could not complete the account digest; next sync retries'
        );
    }
};

/**
 * Runs one Google Calendar → occupancy sync for a single accommodation as a
 * declarative full-window reconcile (see module doc).
 *
 * @param params.accommodationId - The accommodation whose connection to sync.
 * @param params.unitId - The unit of the connection, or `null` for a common listing.
 * @param params.signal - Gives up asking Google when it aborts; the failure is recorded.
 * @returns A discriminated {@link CalendarSyncResult}. Never throws for
 * operational failures — the outcome is also persisted on the connection.
 *
 * @example
 * ```ts
 * const result = await syncAccommodationCalendar({ accommodationId, unitId: null });
 * if (result.status === 'error') { // host may need to reconnect
 * }
 * ```
 */
export const syncAccommodationCalendar = async (params: {
    accommodationId: string;
    unitId: string | null;
    signal?: AbortSignal;
}): Promise<CalendarSyncResult> => {
    const { accommodationId, unitId, signal } = params;
    const giveUp = signal === undefined ? {} : { signal };
    const runStartedAt = new Date();

    const credential = await getGoogleCredential({ accommodationId, unitId });
    if (credential === null) {
        return { status: 'skipped', reason: 'no-connection' };
    }
    if (!credential.isActive) {
        return { status: 'skipped', reason: 'inactive' };
    }
    if (credential.externalCalendarId === null) {
        return { status: 'skipped', reason: 'no-calendar-id' };
    }

    const calendarId = credential.externalCalendarId;
    const connection = { accommodationId, connectionId: credential.connectionId };
    const { eventScope } = credential;
    const sourceWith = (credentialMark: CredentialMark): RunSource => ({
        credentialMark,
        onlyIfCalendarId: calendarId,
        onlyIfEventScope: eventScope,
        lastSyncAt: runStartedAt
    });

    // 1. Obtain a valid access token (refreshes transparently).
    let access: GoogleAccess;
    try {
        access = await getValidGoogleAccess({ connectionId: credential.connectionId });
    } catch (error) {
        const source = sourceWith(credential.credentialMark);
        if (error instanceof GoogleTokenRefreshError) {
            return recordFailure(connection, source, error.kind, error.message);
        }
        return recordFailure(connection, source, 'unknown', hideQueryValues({ error }).message);
    }
    // Every write below is about THIS credential: a reconnect discards the run (HOS-4082).
    const { accessToken, credentialMark } = access;
    const source = sourceWith(credentialMark);

    // 1b. Complete the account digest (HOS-4082). The account is identified by its main
    //     calendar's real id; a connection saved before account digests existed gets its
    //     digest here. A failure is logged and the sync continues.
    if (!credential.hasProviderAccountDigest) {
        await completeProviderAccountDigest({
            accessToken,
            connection,
            credentialMark,
            ...giveUp
        });
    }

    // 2. Compute the reconcile window ONCE: start-of-today forward, in the AR
    //    market zone (NOT UTC) so `fromDate` is consistent with how event dates
    //    are extracted (both in SYNC_RESPONSE_TIMEZONE). See
    //    `getTodayInMarketTimezone`'s doc for why UTC would be wrong here.
    const fromDate = getTodayInMarketTimezone();
    // HOS-3115: the fetch (and the import) reaches back to the first of the
    // month so already-finished stays of this month show up; Google returns an
    // event whose END is after `timeMin` with its real start, so a stay that
    // began last month is imported whole. Deletion still starts at `fromDate`.
    const importFromDate = getMonthStartInMarketTimezone({ today: fromDate });
    const windowStart = new Date(`${fromDate}T00:00:00-03:00`);
    const timeMin = new Date(`${importFromDate}T00:00:00-03:00`).toISOString();
    // Upper bound: without it, `singleEvents=true` expands a yearly recurrence
    // for the life of its rule — decades of blocked days (H-131).
    // Advanced in UTC rather than with setMonth(), which reads the month in the
    // process's own timezone. This one was benign — `windowStart` is anchored to
    // -03:00, so under UTC or AR it lands on the intended calendar day either
    // way, and being a day off at the far end of a 24-month horizon changes
    // nothing. It is converted because it is the same shape as the arithmetic
    // that produced HOS-1010, not because it was breaking anything.
    const windowEnd = addCalendarMonths({
        from: windowStart,
        months: SYNC_WINDOW_MONTHS,
        dayOverflow: 'clamp'
    });
    const timeMax = windowEnd.toISOString();

    // 3. FULL fetch of every live event inside the reconcile window.
    let fetched: Awaited<ReturnType<typeof fetchAllPages>>;
    try {
        fetched = await fetchAllPages({ accessToken, calendarId, timeMin, timeMax, signal });
    } catch (error) {
        if (error instanceof GoogleCalendarApiError) {
            const kind = classifyCalendarApiFailure({ error });
            return recordFailure(connection, source, kind, error.message);
        }
        return recordFailure(connection, source, 'unknown', hideQueryValues({ error }).message);
    }

    // 4. Build the DESIRED blocked-date set: one entry per date, first live
    //    event to cover a date wins its provenance. Overlaps collapse to a
    //    single row that stays blocked as long as EITHER event is live.
    const desired = new Map<string, { readonly id: string; readonly title: string | null }>();
    let excludedCount = 0;
    for (const event of fetched.events) {
        // H-131: the connected calendar is the host's PRIMARY one, so it also
        // holds their private life. A contact birthday is not a booking.
        const classification = classifyOccupancyEvent({ event, eventScope });
        if (!classification.include) {
            if (classification.reason !== 'cancelled') {
                excludedCount += 1;
                apiLogger.debug(
                    {
                        accommodationId,
                        externalEventId: event.id,
                        reason: classification.reason
                    },
                    'google-calendar-sync: event excluded from occupancy'
                );
            }
            continue;
        }
        // Truncated to 500 chars (AFTER trimming) to match the DB column's
        // `varchar(500)` cap — a Google event with an oversized summary would
        // otherwise make `batchUpsertSync`'s insert throw "value too long for
        // type character varying(500)", rolling back the entire atomic
        // reconcile and turning the calendar into a poison pill that fails
        // every future sync.
        const trimmedSummary = typeof event.summary === 'string' ? event.summary.trim() : '';
        // Truncate by code point (not UTF-16 unit) so an astral char (emoji)
        // at the 500 boundary is never split into a lone surrogate. `event_title`
        // is varchar(500) — Postgres counts code points, so this always fits.
        const title =
            trimmedSummary.length > 0 ? Array.from(trimmedSummary).slice(0, 500).join('') : null;
        const eventEndDate = markerToDate(event.end);
        for (const date of mapEventToDates(event, accommodationId)) {
            if (
                eventEndDate !== undefined &&
                !isImportableDate({
                    date,
                    endDate: eventEndDate,
                    monthStart: importFromDate,
                    today: fromDate
                })
            ) {
                continue;
            }
            if (!desired.has(date)) {
                desired.set(date, { id: event.id, title });
            }
        }
    }
    // HOS-3115: past days ARE imported now, so there is no clamp to `fromDate`.
    // This is safe for the "past rows are never touched" invariant because the
    // model only DELETES `date >= fromDate` and inserts with ON CONFLICT DO
    // NOTHING: a past row that already exists is neither removed nor rewritten,
    // and only the missing ones are added.
    const rows = [...desired].map(([date, { id, title }]) => ({
        date,
        externalEventId: id,
        eventTitle: title
    }));

    // 5. Atomically replace all future GOOGLE_CALENDAR rows with the desired
    //    set (never touches MANUAL rows).
    let removed: number;
    let inserted: number;
    try {
        const written = await accommodationOccupancyModel.replaceFutureSyncOccupancy({
            accommodationId,
            unitId,
            source: PROVIDER,
            fromDate,
            rows,
            createdById: credential.createdById,
            // HOS-3112: only write if the host did not switch calendar while this
            // run was fetching; otherwise the old calendar's days would be
            // re-inserted and (past rows being append-only) kept forever.
            onlyIfCalendarId: calendarId,
            credentialMark,
            // HOS-4604: same protection for a scope change mid-run.
            onlyIfEventScope: eventScope,
            runStartedAt
        });
        if (written.aborted === true) {
            return {
                status: 'skipped',
                reason: written.unitDeleted === true ? 'unit-deleted' : 'calendar-changed'
            };
        }
        ({ removed, inserted } = written);
    } catch (error) {
        return recordFailure(connection, source, 'unknown', hideQueryValues({ error }).message);
    }

    // 6. Persist success. No syncToken — incremental sync is intentionally
    //    dropped (see module doc).
    const synced = await accommodationCalendarSyncModel.updateSyncState({
        ...source,
        connectionId: credential.connectionId,
        lastSyncStatus: CalendarSyncStatusEnum.OK,
        lastErrorMessage: null,
        lastErrorKind: null,
        ...(fetched.calendarName === undefined
            ? {}
            : // Only fills an empty name. Cut by code point to `varchar(255)`.
              { fallbackCalendarName: Array.from(fetched.calendarName).slice(0, 255).join('') })
    });
    if (synced === null) return DISCARDED;

    if (!credential.hasFeedDigest) {
        await completeFeedDigest({
            ...connection,
            provider: PROVIDER,
            externalCalendarId: calendarId,
            credentialMark,
            resolveDigest: () => resolveGoogleDigest({ accessToken, calendarId, ...giveUp })
        });
    }

    return {
        status: 'ok',
        eventsProcessed: fetched.events.length,
        eventsExcluded: excludedCount,
        datesUpserted: inserted,
        datesRemoved: removed,
        fullSync: true
    };
};
