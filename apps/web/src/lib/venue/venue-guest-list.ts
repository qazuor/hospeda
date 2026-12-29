/**
 * @file venue-guest-list.ts
 * @description Pure helpers and the HTTP client of the venue guest list web
 * surfaces (HOS-2274): the public sign-up island, the "Mi cuenta" reservations
 * page and the owner panel.
 *
 * ## One module, three surfaces
 *
 * The three surfaces share the occurrence-date window and the error mapping, and
 * the routes they call are one family (spec 6.5), so the paths live here once.
 * Every call goes through `apiClient` (which unwraps the `{ success, data }`
 * envelope) except the CSV download, which needs the raw body and is a `fetch`
 * with `credentials: 'include'` (the API is a different origin).
 *
 * ## Dates
 *
 * "Today" is the venue's day (`VENUE_EVENT_TIME_ZONE`), not the browser's: the
 * API validates the 14-day window against the same zone. The page is cacheable,
 * so no island computes a date during SSR; each one reads the clock after mount.
 */

import {
    getVenueEventZonedNow,
    VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS,
    type VenueGuestEntryStatus,
    VenueGuestEntryStatusEnum,
    type VenueGuestListConfig,
    type VenueGuestListConfigInput,
    type VenueGuestListMarkAction,
    type VenueGuestListMyEntry,
    type VenueGuestListPublicStatus,
    type VenueGuestListView
} from '@repo/schemas';
import { apiClient } from '@/lib/api/client';
import type { ApiError, ApiResult } from '@/lib/api/types';
import { getApiUrl } from '@/lib/env';

/** The recurrence facts the date window needs from one agenda event. */
export interface GuestListEventShape {
    readonly recurrence: 'once' | 'weekly';
    /** `YYYY-MM-DD` for a `once` event, `null` otherwise. */
    readonly date: string | null;
    /** `0` (Sunday) … `6` (Saturday) for a `weekly` event, `null` otherwise. */
    readonly weekday: number | null;
}

/** Adds `days` to a `YYYY-MM-DD` string using UTC arithmetic (no DST drift). */
export function addDaysToIsoDate({
    date,
    days
}: {
    readonly date: string;
    readonly days: number;
}): string {
    const [year, month, day] = date.split('-').map(Number);
    const moment = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
    return moment.toISOString().slice(0, 10);
}

/** Weekday (`0` = Sunday) of a `YYYY-MM-DD` string. */
function weekdayOf({ date }: { readonly date: string }): number {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
}

/** Today in the venue's zone as `YYYY-MM-DD`. */
export function venueToday({ now = new Date() }: { readonly now?: Date } = {}): string {
    return getVenueEventZonedNow({ now }).date;
}

/**
 * The occurrence dates a guest list can be joined on.
 *
 * - `once`: its own date, while it is not in the past.
 * - `weekly`: every date from today up to {@link VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS}
 *   days ahead (both ends included, as the service admits it) that falls on the
 *   event's weekday.
 *
 * @param input.event - The recurrence facts of the agenda event.
 * @param input.today - Today in the venue's zone, `YYYY-MM-DD`.
 * @returns Ascending `YYYY-MM-DD` dates; empty when there is none to offer.
 */
export function upcomingGuestListDates({
    event,
    today
}: {
    readonly event: GuestListEventShape;
    readonly today: string;
}): readonly string[] {
    if (event.recurrence === 'once') {
        return event.date !== null && event.date >= today ? [event.date] : [];
    }
    if (event.weekday === null) return [];
    const dates: string[] = [];
    // Inclusive of day 14: the service admits `date <= today + 14` (`admitOccurrenceDate`).
    for (let offset = 0; offset <= VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS; offset += 1) {
        const candidate = addDaysToIsoDate({ date: today, days: offset });
        if (weekdayOf({ date: candidate }) === event.weekday) dates.push(candidate);
    }
    return dates;
}

/**
 * The actions the venue may take on an entry of the given status. Mirrors the
 * service transition table (`venue-guest-list.transitions.ts`): the API stays
 * the authority and answers 409 for anything else.
 */
export function availableEntryActions({
    status
}: {
    readonly status: VenueGuestEntryStatus;
}): readonly VenueGuestListMarkAction[] {
    if (status === VenueGuestEntryStatusEnum.CONFIRMED) return ['check_in', 'no_show', 'cancel'];
    if (status === VenueGuestEntryStatusEnum.CHECKED_IN) return ['no_show'];
    return [];
}

/** What a sign-up refusal means for the public island. */
export type GuestListRegisterFailure =
    | 'full'
    | 'closed'
    | 'already-registered'
    | 'email-not-verified'
    | 'sign-in'
    | 'rate-limited'
    | 'error';

/**
 * Maps an API refusal of the register call to the state the island renders.
 * The `reason` (or `code`) is the contract; the status is the fallback.
 */
export function classifyRegisterFailure({
    error
}: {
    readonly error: ApiError;
}): GuestListRegisterFailure {
    const marker = error.reason ?? error.code;
    if (marker === 'LIST_FULL') return 'full';
    if (marker === 'LIST_CLOSED') return 'closed';
    if (marker === 'ALREADY_REGISTERED') return 'already-registered';
    if (marker === 'EMAIL_NOT_VERIFIED' || error.code === 'EMAIL_NOT_VERIFIED') {
        return 'email-not-verified';
    }
    if (error.status === 401) return 'sign-in';
    if (error.status === 429) return 'rate-limited';
    return 'error';
}

const venuePath = (listingId: string): string => `/api/v1/protected/venues/${listingId}`;

/** Query value of the read routes: `date` is omitted when `undefined`. */
function dateParams({ date }: { readonly date?: string }): Record<string, string> | undefined {
    return date ? { date } : undefined;
}

/** The venue guest list routes, one function per route of spec 6.5. */
export const venueGuestListApi = {
    /** `GET /public/venues/:id/events/:eventId/guest-list-status?date=`: a 404 means "no list". */
    getPublicStatus({
        venueId,
        eventId,
        date
    }: {
        readonly venueId: string;
        readonly eventId: string;
        readonly date: string;
    }): Promise<ApiResult<VenueGuestListPublicStatus>> {
        return apiClient.get<VenueGuestListPublicStatus>({
            path: `/api/v1/public/venues/${venueId}/events/${eventId}/guest-list-status`,
            params: { date }
        });
    },

    /** `POST /protected/guest-list-entries`: sign the session user up. */
    register({
        eventId,
        date,
        companions
    }: {
        readonly eventId: string;
        readonly date: string;
        readonly companions: number;
    }): Promise<ApiResult<VenueGuestListMyEntry>> {
        return apiClient.postProtected({
            path: '/api/v1/protected/guest-list-entries',
            body: { eventId, date, companions }
        });
    },

    /** `GET /protected/me/guest-list-entries`: the session user's own entries (`{ items }`). */
    listMine(): Promise<ApiResult<{ readonly items: readonly VenueGuestListMyEntry[] }>> {
        return apiClient.getProtected<{ readonly items: readonly VenueGuestListMyEntry[] }>({
            path: '/api/v1/protected/me/guest-list-entries'
        });
    },

    /** `POST /protected/me/guest-list-entries/:id/cancel`. */
    cancelMine({ entryId }: { readonly entryId: string }): Promise<ApiResult<unknown>> {
        return apiClient.postProtected({
            path: `/api/v1/protected/me/guest-list-entries/${entryId}/cancel`
        });
    },

    /** `GET /protected/venues/:id/events/:eventId/guest-list?date=`: a 404 means "no list". */
    getOwnerView({
        listingId,
        eventId,
        date
    }: {
        readonly listingId: string;
        readonly eventId: string;
        readonly date?: string;
    }): Promise<ApiResult<VenueGuestListView>> {
        return apiClient.getProtected<VenueGuestListView>({
            path: `${venuePath(listingId)}/events/${eventId}/guest-list`,
            params: dateParams({ date })
        });
    },

    /** `PUT /protected/venues/:id/events/:eventId/guest-list`: create or update the config. */
    saveConfig({
        listingId,
        eventId,
        config
    }: {
        readonly listingId: string;
        readonly eventId: string;
        readonly config: VenueGuestListConfigInput;
    }): Promise<ApiResult<VenueGuestListConfig>> {
        return apiClient.put<VenueGuestListConfig>({
            path: `${venuePath(listingId)}/events/${eventId}/guest-list`,
            body: config
        });
    },

    /** `DELETE /protected/venues/:id/events/:eventId/guest-list`: close and cancel active entries. */
    closeList({
        listingId,
        eventId
    }: {
        readonly listingId: string;
        readonly eventId: string;
    }): Promise<ApiResult<unknown>> {
        return apiClient.delete({ path: `${venuePath(listingId)}/events/${eventId}/guest-list` });
    },

    /** `PATCH /protected/venues/:id/guest-list-entries/:entryId`. */
    markEntry({
        listingId,
        entryId,
        action
    }: {
        readonly listingId: string;
        readonly entryId: string;
        readonly action: VenueGuestListMarkAction;
    }): Promise<ApiResult<unknown>> {
        return apiClient.patch({
            path: `${venuePath(listingId)}/guest-list-entries/${entryId}`,
            body: { action }
        });
    }
};

/** Reads in flight per user, so the islands of one agenda share a single request. */
const inFlightEntries = new Map<string, Promise<readonly VenueGuestListMyEntry[]>>();

/**
 * The signed-in user's guest-list entries. Concurrent callers share one request;
 * nothing is kept after it settles, so a later call always reads fresh data.
 *
 * @returns The entries, or an empty list when they cannot be read.
 */
export function fetchMyGuestEntries({
    userId
}: {
    readonly userId: string;
}): Promise<readonly VenueGuestListMyEntry[]> {
    const pending = inFlightEntries.get(userId);
    if (pending) return pending;
    const request = (async () => {
        try {
            const result = await venueGuestListApi.listMine();
            return result.ok ? result.data.items : [];
        } catch {
            return [];
        } finally {
            inFlightEntries.delete(userId);
        }
    })();
    inFlightEntries.set(userId, request);
    return request;
}

/**
 * Downloads the CSV of one date of a list through an authenticated `fetch`
 * (a plain anchor would travel without the session cookie, see
 * `ExperienceCertificatePanel`). Never throws.
 *
 * @returns Whether the file was handed to the browser.
 */
export async function downloadGuestListCsv({
    listingId,
    eventId,
    date,
    fetchImpl = fetch
}: {
    readonly listingId: string;
    readonly eventId: string;
    readonly date: string;
    readonly fetchImpl?: typeof fetch;
}): Promise<boolean> {
    try {
        const url = `${getApiUrl().replace(/\/$/, '')}${venuePath(listingId)}/events/${eventId}/guest-list.csv?date=${encodeURIComponent(date)}`;
        const response = await fetchImpl(url, { credentials: 'include' });
        if (!response.ok) return false;
        const objectUrl = URL.createObjectURL(await response.blob());
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = `guest-list-${date}.csv`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
        return true;
    } catch {
        return false;
    }
}
