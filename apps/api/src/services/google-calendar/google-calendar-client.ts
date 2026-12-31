/**
 * Google Calendar REST client (HOS-157 Phase 2 — Layer 3).
 *
 * Thin native-`fetch` client over the Google Calendar API v3 `events.list`
 * endpoint, exposing exactly what the occupancy sync service needs: a single
 * page fetch that supports both full and incremental synchronization.
 *
 * ## Full vs incremental sync
 *
 * - **Full sync** (no `syncToken`): pass `timeMin` to bound the window. The
 *   final page's response carries `nextSyncToken`, which the caller stores for
 *   the next run.
 * - **Incremental sync** (`syncToken` from a prior run): only entries changed
 *   since that token are returned, INCLUDING deleted events (`status:
 *   'cancelled'`). `showDeleted` cannot be false in this mode, so this client
 *   never sends it. When the token has expired, Google responds `410 GONE`
 *   (`reason: fullSyncRequired`) — surfaced here as
 *   {@link GoogleCalendarSyncTokenInvalidError} so the caller can wipe its
 *   stored token and re-run a full sync.
 *
 * Pagination is the caller's responsibility: follow `nextPageToken` until it is
 * absent, keeping every other parameter (notably `syncToken`) identical across
 * pages, per Google's sync guide.
 *
 * @see https://developers.google.com/workspace/calendar/api/guides/sync
 * @see https://developers.google.com/workspace/calendar/api/v3/reference/events/list
 * @module services/google-calendar/google-calendar-client
 */

/** Base URL for the Google Calendar API v3 events collection. */
const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars';

/**
 * Hard ceilings on a single Calendar API round trip, in milliseconds (HOS-3112).
 *
 * These calls sit on SYNCHRONOUS paths: the OAuth callback awaits the first sync
 * before its 302, and the host panel's status read asks Google for the calendar
 * name. A bare `fetch` has no timeout of its own, so a Google that connects and
 * goes quiet would hold the request until Cloudflare answers 524. Same pattern
 * as the revoke call in `google-oauth-client.ts` (HOS-663).
 */
const EVENTS_LIST_TIMEOUT_MS = 15_000;
const CALENDAR_LIST_TIMEOUT_MS = 10_000;

/** Default page size for `events.list` (Google's max is 2500). */
const DEFAULT_MAX_RESULTS = 250;

/**
 * A single event's start or end marker. Google uses `date` (inclusive start /
 * EXCLUSIVE end) for all-day events and `dateTime` (RFC3339, with offset) for
 * timed events — exactly one is present.
 */
export interface GoogleCalendarEventDate {
    /** All-day marker, `YYYY-MM-DD`. Present for all-day events. */
    readonly date?: string;
    /** Timed marker, RFC3339 with offset (e.g. `2026-07-10T14:00:00-03:00`). Present for timed events. */
    readonly dateTime?: string;
    /** IANA timezone name Google associated with the marker, when provided. */
    readonly timeZone?: string;
}

/**
 * The subset of a Google Calendar event the occupancy sync consumes. Google
 * returns many more fields; only these are read.
 */
export interface GoogleCalendarEvent {
    /** Stable event id, used as `externalEventId` on the occupancy rows. */
    readonly id: string;
    /** Event title, shown in the occupancy calendar's event bars (HOS-175). */
    readonly summary?: string;
    /** Event status. `'cancelled'` marks a deletion in incremental sync results. */
    readonly status?: string;
    /** Event start marker (absent on some cancelled events in incremental results). */
    readonly start?: GoogleCalendarEventDate;
    /** Event end marker (absent on some cancelled events in incremental results). */
    readonly end?: GoogleCalendarEventDate;
    /**
     * Google's own classification of the entry.
     *
     * `'default'` is an ordinary calendar event. The other values are entries
     * Google synthesises on the primary calendar that nobody ever "booked":
     * `'birthday'` (contact birthdays and anniversaries, recurring yearly and
     * effectively forever), `'workingLocation'`, `'focusTime'`, `'outOfOffice'`,
     * `'fromGmail'`.
     *
     * Absent on older responses, in which case the entry is treated as
     * `'default'`.
     *
     * @see https://developers.google.com/workspace/calendar/api/v3/reference/events
     */
    readonly eventType?: string;
    /**
     * Whether the event blocks time on the calendar: `'opaque'` (busy — the
     * default) or `'transparent'` (free).
     *
     * Google marks birthdays and most informational all-day entries
     * `'transparent'`. An entry the owner does not consider to occupy their own
     * time cannot sensibly occupy their accommodation either.
     */
    readonly transparency?: string;
}

/**
 * One page of `events.list` output.
 */
export interface ListEventsResult {
    /** The events on this page. */
    readonly items: readonly GoogleCalendarEvent[];
    /** Present when more pages remain — pass back as `pageToken` to continue. */
    readonly nextPageToken?: string;
    /** Present ONLY on the final page — store for the next incremental sync. */
    readonly nextSyncToken?: string;
    /** Title of the calendar the events belong to (HOS-4604). */
    readonly summary?: string;
}

/**
 * Input for {@link listEvents}.
 */
export interface ListEventsInput {
    /** A valid Google OAuth access token (obtained via the token service). */
    readonly accessToken: string;
    /** The calendar id to read (e.g. `'primary'`). */
    readonly calendarId: string;
    /** Incremental sync token from a prior run. Omit for a full sync. */
    readonly syncToken?: string;
    /** Full-sync lower bound (RFC3339). Only used when `syncToken` is absent. */
    readonly timeMin?: string;
    /**
     * Full-sync UPPER bound (RFC3339). Only used when `syncToken` is absent.
     *
     * Without it, `singleEvents=true` makes Google expand every yearly
     * recurrence to the end of its rule — which for a contact birthday is
     * decades. Bounding the window is what keeps a sync from writing occupancy
     * rows into 2056 (H-131).
     */
    readonly timeMax?: string;
    /** Pagination cursor from a prior page's `nextPageToken`. */
    readonly pageToken?: string;
    /** Page size (default {@link DEFAULT_MAX_RESULTS}). */
    readonly maxResults?: number;
    /**
     * IANA timezone the response's `dateTime` values should be formatted in
     * (Calendar API `timeZone` param). Google normalizes every timed event to
     * this zone server-side, so the caller's date extraction is deterministic
     * regardless of the calendar's own default zone. All-day `date` values are
     * unaffected. When omitted, Google uses the calendar's default zone.
     */
    readonly timeZone?: string;
}

/**
 * Thrown when Google responds `410 GONE` with `reason: fullSyncRequired` — the
 * stored `syncToken` is no longer valid. The caller must clear its stored token
 * and re-run a full sync.
 */
export class GoogleCalendarSyncTokenInvalidError extends Error {
    constructor(
        message = 'Google Calendar sync token is no longer valid; a full sync is required'
    ) {
        super(message);
        this.name = 'GoogleCalendarSyncTokenInvalidError';
    }
}

/**
 * Thrown for any non-2xx `events.list` response other than the 410 handled by
 * {@link GoogleCalendarSyncTokenInvalidError}. Carries the HTTP status so the
 * sync service can classify retryable (5xx/429) vs terminal (401/403) failures.
 */
export class GoogleCalendarApiError extends Error {
    /** HTTP status code returned by the Calendar API. */
    public readonly status: number;
    /** Parsed JSON error body, when available. */
    public readonly body?: Record<string, unknown>;

    constructor(message: string, status: number, body?: Record<string, unknown>) {
        super(message);
        this.name = 'GoogleCalendarApiError';
        this.status = status;
        this.body = body;
    }
}

/**
 * `error.errors[].reason` values Google sends with a 403 when the caller hit a
 * usage limit, as opposed to having lost access to the calendar.
 *
 * @see https://developers.google.com/workspace/calendar/api/guides/errors
 */
const RATE_LIMIT_REASONS: ReadonlySet<string> = new Set([
    'rateLimitExceeded',
    'userRateLimitExceeded',
    'quotaExceeded',
    'dailyLimitExceeded'
]);

/**
 * Tells whether a Calendar API failure is a rate or quota limit (HOS-4604).
 *
 * @param input.error - The API error, with the parsed body Google returned.
 * @returns `true` for a 429, or a 403 whose reason is a usage limit.
 */
export const isGoogleRateLimitError = (input: { error: GoogleCalendarApiError }): boolean => {
    const { status, body } = input.error;
    if (status === 429) {
        return true;
    }
    if (status !== 403) {
        return false;
    }
    const detail = body?.error as { errors?: unknown; status?: unknown } | undefined;
    if (detail?.status === 'RESOURCE_EXHAUSTED') {
        return true;
    }
    return (
        Array.isArray(detail?.errors) &&
        detail.errors.some((entry) =>
            RATE_LIMIT_REASONS.has((entry as { reason?: string } | null)?.reason ?? '')
        )
    );
};

/**
 * Attempts to parse a fetch `Response` body as JSON, returning `undefined` on
 * empty/invalid bodies.
 *
 * @param response - The fetch `Response` to parse.
 * @returns The parsed JSON, or `undefined`.
 */
const tryParseJson = async (response: Response): Promise<Record<string, unknown> | undefined> => {
    try {
        const text = await response.text();
        if (!text) {
            return undefined;
        }
        return JSON.parse(text) as Record<string, unknown>;
    } catch {
        return undefined;
    }
};

/**
 * Detects Google's `fullSyncRequired` reason inside a parsed 410 error body.
 *
 * @param body - The parsed error body from a 410 response.
 * @returns `true` when the body's nested `error.errors[].reason` is `fullSyncRequired`.
 */
const isFullSyncRequired = (body: Record<string, unknown> | undefined): boolean => {
    if (body === undefined) {
        // A bare 410 with no parseable body is still treated as a stale token —
        // the safe action (full resync) is the same either way.
        return true;
    }
    const error = body.error;
    if (typeof error !== 'object' || error === null) {
        return true;
    }
    const errors = (error as { errors?: unknown }).errors;
    if (!Array.isArray(errors)) {
        return true;
    }
    return errors.some(
        (e) =>
            typeof e === 'object' &&
            e !== null &&
            (e as { reason?: unknown }).reason === 'fullSyncRequired'
    );
};

/**
 * Builds the `events.list` query string for a single page.
 *
 * @param input - The list parameters.
 * @returns A `URLSearchParams` for the request.
 */
const buildQuery = (input: ListEventsInput): URLSearchParams => {
    const query = new URLSearchParams({
        singleEvents: 'true',
        maxResults: String(input.maxResults ?? DEFAULT_MAX_RESULTS)
    });
    if (input.syncToken === undefined) {
        // Full sync: bound the window on BOTH sides. `timeMin` keeps past events
        // out; `timeMax` keeps `singleEvents=true` from expanding a yearly
        // recurrence for the lifetime of its rule (H-131).
        if (input.timeMin !== undefined) {
            query.set('timeMin', input.timeMin);
        }
        if (input.timeMax !== undefined) {
            query.set('timeMax', input.timeMax);
        }
    } else {
        // Incremental: syncToken is incompatible with timeMin/showDeleted=false.
        query.set('syncToken', input.syncToken);
    }
    if (input.pageToken !== undefined) {
        query.set('pageToken', input.pageToken);
    }
    if (input.timeZone !== undefined) {
        // Google formats every returned dateTime in this zone, making the
        // caller's date extraction deterministic across calendar zones.
        query.set('timeZone', input.timeZone);
    }
    return query;
};

/**
 * Fetches a single page of events from the Google Calendar API.
 *
 * @param input - The calendar id, access token, and sync/pagination params.
 * @returns One {@link ListEventsResult} page.
 * @throws {GoogleCalendarSyncTokenInvalidError} On `410 GONE` (stale sync token).
 * @throws {GoogleCalendarApiError} On any other non-2xx response.
 *
 * @example
 * ```ts
 * const page = await listEvents({ accessToken, calendarId: 'primary', syncToken });
 * for (const event of page.items) { ... }
 * // follow page.nextPageToken until absent; store page.nextSyncToken at the end.
 * ```
 */
export const listEvents = async (input: ListEventsInput): Promise<ListEventsResult> => {
    const query = buildQuery(input);
    const url = `${GOOGLE_CALENDAR_API_BASE}/${encodeURIComponent(input.calendarId)}/events?${query.toString()}`;

    const response = await fetch(url, {
        method: 'GET',
        headers: {
            Authorization: `Bearer ${input.accessToken}`,
            Accept: 'application/json'
        },
        signal: AbortSignal.timeout(EVENTS_LIST_TIMEOUT_MS)
    });

    if (response.status === 410) {
        const body = await tryParseJson(response);
        if (isFullSyncRequired(body)) {
            throw new GoogleCalendarSyncTokenInvalidError();
        }
        throw new GoogleCalendarApiError('Google Calendar returned 410', 410, body);
    }

    if (!response.ok) {
        const body = await tryParseJson(response);
        throw new GoogleCalendarApiError(
            `Google Calendar events.list failed with status ${response.status}`,
            response.status,
            body
        );
    }

    const raw = (await response.json()) as {
        items?: GoogleCalendarEvent[];
        nextPageToken?: string;
        nextSyncToken?: string;
        summary?: string;
    };

    return {
        items: raw.items ?? [],
        ...(raw.summary === undefined ? {} : { summary: raw.summary }),
        ...(raw.nextPageToken === undefined ? {} : { nextPageToken: raw.nextPageToken }),
        ...(raw.nextSyncToken === undefined ? {} : { nextSyncToken: raw.nextSyncToken })
    };
};

/** Base URL for the Google Calendar API v3 `calendarList` collection. */
const GOOGLE_CALENDAR_LIST_URL = 'https://www.googleapis.com/calendar/v3/users/me/calendarList';

/**
 * One entry of the account's calendar list (HOS-3112). Only the fields the
 * calendar picker needs.
 */
export interface GoogleCalendarListEntry {
    /** Calendar id used in `events.list`. */
    readonly id: string;
    /** Display name: the user's own override when set, else Google's summary. */
    readonly name: string;
    /** Hex background colour, when Google provides one. */
    readonly color: string | null;
    /** Whether this is the account's primary calendar. */
    readonly primary: boolean;
}

/** Raw `calendarList` entry as Google returns it. */
interface RawCalendarListEntry {
    id?: string;
    summary?: string;
    summaryOverride?: string;
    backgroundColor?: string;
    primary?: boolean;
    deleted?: boolean;
}

/**
 * Maps a raw `calendarList` entry to a {@link GoogleCalendarListEntry}, or
 * `null` when it is unusable (no id, or deleted).
 */
const toListEntry = (raw: RawCalendarListEntry): GoogleCalendarListEntry | null => {
    if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.deleted === true) {
        return null;
    }
    const override = raw.summaryOverride?.trim();
    const summary = raw.summary?.trim();
    return {
        id: raw.id,
        name: override || summary || raw.id,
        color: typeof raw.backgroundColor === 'string' ? raw.backgroundColor : null,
        primary: raw.primary === true
    };
};

/**
 * Lists every calendar of the connected Google account (`calendarList.list`),
 * following pagination. Works with the `calendar.readonly` scope the connection
 * already holds.
 *
 * @param input.accessToken - A valid Google OAuth access token.
 * @returns The account's calendars, in Google's order.
 * @throws {GoogleCalendarApiError} On any non-2xx response.
 */
export const listCalendars = async (input: {
    readonly accessToken: string;
}): Promise<GoogleCalendarListEntry[]> => {
    const entries: GoogleCalendarListEntry[] = [];
    let pageToken: string | undefined;

    do {
        const query = new URLSearchParams({ maxResults: '250' });
        if (pageToken !== undefined) {
            query.set('pageToken', pageToken);
        }
        const response = await fetch(`${GOOGLE_CALENDAR_LIST_URL}?${query.toString()}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${input.accessToken}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(CALENDAR_LIST_TIMEOUT_MS)
        });
        if (!response.ok) {
            const body = await tryParseJson(response);
            throw new GoogleCalendarApiError(
                `Google Calendar calendarList.list failed with status ${response.status}`,
                response.status,
                body
            );
        }
        const raw = (await response.json()) as {
            items?: RawCalendarListEntry[];
            nextPageToken?: string;
        };
        for (const item of raw.items ?? []) {
            const entry = toListEntry(item);
            if (entry !== null) {
                entries.push(entry);
            }
        }
        pageToken = raw.nextPageToken;
    } while (pageToken !== undefined);

    return entries;
};

/**
 * Reads a single calendar of the account's list (`calendarList.get`). Accepts
 * the `primary` alias.
 *
 * @param input.accessToken - A valid Google OAuth access token.
 * @param input.calendarId - The calendar id (or `primary`).
 * @param input.timeoutMs - Optional round-trip ceiling in ms.
 * @returns The entry, or `null` when Google answers 404 or the entry is unusable.
 * @throws {GoogleCalendarApiError} On any other non-2xx response.
 */
export const getCalendarListEntry = async (input: {
    readonly accessToken: string;
    readonly calendarId: string;
    /** Round-trip ceiling in ms. Callers on a latency-sensitive read pass a short one. */
    readonly timeoutMs?: number;
}): Promise<GoogleCalendarListEntry | null> => {
    const response = await fetch(
        `${GOOGLE_CALENDAR_LIST_URL}/${encodeURIComponent(input.calendarId)}`,
        {
            method: 'GET',
            headers: { Authorization: `Bearer ${input.accessToken}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(input.timeoutMs ?? CALENDAR_LIST_TIMEOUT_MS)
        }
    );
    if (response.status === 404) {
        return null;
    }
    if (!response.ok) {
        const body = await tryParseJson(response);
        throw new GoogleCalendarApiError(
            `Google Calendar calendarList.get failed with status ${response.status}`,
            response.status,
            body
        );
    }
    return toListEntry((await response.json()) as RawCalendarListEntry);
};
