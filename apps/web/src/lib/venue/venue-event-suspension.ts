/**
 * @file venue-event-suspension.ts
 * @description Pure helpers for the "suspended event" state (HOS-2269).
 *
 * `suspendedForDate` is a market-zone calendar day (`YYYY-MM-DD`) that the API
 * pins to the next occurrence of an event. Nothing clears it: the suspension is
 * simply over once that day has passed, so both helpers compare against "today"
 * and need no job (HOS-2269 AC-6).
 */

import { getVenueEventZonedNow } from '@repo/schemas';

/** Today in the market zone, `YYYY-MM-DD`. Injected `now` keeps callers testable. */
function todayOf({ now }: { readonly now: Date }): string {
    return getVenueEventZonedNow({ now }).date;
}

/** Weekday (Sunday = 0) of a `YYYY-MM-DD` calendar day. */
function weekdayOf({ date }: { readonly date: string }): number {
    return new Date(
        Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
    ).getUTCDay();
}

/** Adds whole calendar days to a `YYYY-MM-DD` day. */
function addDays({ date, days }: { readonly date: string; readonly days: number }): string {
    return new Date(
        Date.UTC(
            Number(date.slice(0, 4)),
            Number(date.slice(5, 7)) - 1,
            Number(date.slice(8, 10)) + days
        )
    )
        .toISOString()
        .slice(0, 10);
}

/**
 * Whether a stored suspension still stands: its day is today or later. Used by
 * the editor to decide between "Suspender" and "Reanudar".
 *
 * @param input - `{ suspendedForDate, now }`.
 * @returns `true` while the suspended day has not passed.
 */
export function isSuspensionActive(input: {
    readonly suspendedForDate: string | null | undefined;
    readonly now: Date;
}): boolean {
    const { suspendedForDate, now } = input;
    return typeof suspendedForDate === 'string' && suspendedForDate >= todayOf({ now });
}

/**
 * Whether the public page must show an event as suspended: the suspended day IS
 * the event's next occurrence day (today counts until the day ends, even once
 * the start time passed). A weekly event is suspended for ONE date, so the
 * following week it reads as normal again without anything running.
 *
 * @param input - The event's recurrence fields, its `suspendedForDate` and `now`.
 * @returns `true` when the chip must show and "Avisame" must be hidden.
 */
export function isSuspendedForNextOccurrence(input: {
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
    readonly suspendedForDate: string | null | undefined;
    readonly now: Date;
}): boolean {
    const { recurrence, date, weekday, suspendedForDate, now } = input;
    if (!suspendedForDate) {
        return false;
    }
    const today = todayOf({ now });
    if (suspendedForDate < today) {
        return false;
    }
    if (recurrence === 'once') {
        return date === suspendedForDate;
    }
    if (weekday === null) {
        return false;
    }
    const offset = (weekday - weekdayOf({ date: today }) + 7) % 7;
    return addDays({ date: today, days: offset }) === suspendedForDate;
}

/**
 * Reads `suspendedForDate` out of a suspend/resume response. The route answers
 * the updated event, either bare or wrapped as `{ event }`; anything else is
 * not ours to interpret and yields `undefined` (the caller keeps what it knew).
 *
 * @param data - The unwrapped response body, of unknown shape.
 * @returns The day, `null` when the event is not suspended, `undefined` when the
 * body carries no such field.
 */
export function readSuspendedDateFromResponse(data: unknown): string | null | undefined {
    if (typeof data !== 'object' || data === null) {
        return undefined;
    }
    const record = data as Record<string, unknown>;
    const source =
        typeof record.event === 'object' && record.event !== null
            ? (record.event as Record<string, unknown>)
            : record;
    const value = source.suspendedForDate;
    if (value === null) {
        return null;
    }
    return typeof value === 'string' ? value : undefined;
}

/** Which message a refused suspend or resume call maps to. */
export type SuspensionErrorKind = 'conflict' | 'noNext' | 'forbidden' | 'generic';

/**
 * Maps the HTTP status of a refused suspend/resume call (HOS-2269 6.2:
 * 409 conflict, 422 nothing to suspend, 403 not allowed; 404 is a generic
 * failure, the event is not the caller's to learn about).
 *
 * @param status - The response status.
 * @returns The message kind.
 */
export function classifySuspensionError(status: number | undefined): SuspensionErrorKind {
    if (status === 409) return 'conflict';
    if (status === 422) return 'noNext';
    if (status === 403) return 'forbidden';
    return 'generic';
}
