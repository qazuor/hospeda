/**
 * Next occurrence of a venue event (HOS-2267, spec 6.6).
 * @module utils/venue-event-occurrence
 *
 * Pure and clock-free: the caller injects `from`. Days are market-zone calendar
 * days (`America/Argentina/Buenos_Aires`), resolved through the shared
 * `local-day` primitives, never through the process zone. An event that crosses
 * midnight (22:00 to 02:00) belongs to the day it STARTS.
 */
import { getLocalDateString, getUtcInstantForLocalMidnight, MARKET_TIMEZONE } from './local-day';

const MS_PER_MINUTE = 60_000;

/** How often the event repeats. Mirrors the `venue_events.recurrence` column. */
export type VenueEventOccurrenceRecurrence = 'once' | 'weekly';

/** Input for {@link computeNextOccurrence}. */
export interface ComputeNextOccurrenceInput {
    /** `once` has a `date`; `weekly` has a `weekday`. */
    readonly recurrence: VenueEventOccurrenceRecurrence;
    /** Calendar date `YYYY-MM-DD` of a one-off event (ignored for `weekly`). */
    readonly date: string | null;
    /** Weekday of a weekly event, Sunday = 0 like the column (ignored for `once`). */
    readonly weekday: number | null;
    /** Start time `HH:MM` or `HH:MM:SS`, market-zone wall clock. */
    readonly startTime: string;
    /** The instant to look from. An occurrence starting exactly at `from` is NOT next. */
    readonly from: Date;
}

/** One occurrence of an event. */
export interface VenueEventOccurrence {
    /** Market-zone calendar day the occurrence STARTS on, `YYYY-MM-DD`. */
    readonly date: string;
    /** The UTC instant the occurrence starts. */
    readonly startsAt: Date;
}

/** Input for {@link occurrenceStartInstant}. */
export interface OccurrenceStartInstantInput {
    /** Market-zone calendar day, `YYYY-MM-DD`. */
    readonly date: string;
    /** Start time `HH:MM` or `HH:MM:SS`. */
    readonly startTime: string;
}

/**
 * Parses `HH:MM[:SS]` into minutes since midnight.
 *
 * @param time - Wall-clock time.
 * @returns Minutes since local midnight.
 * @throws {Error} If `time` is not a valid 24h time.
 */
export function parseTimeToMinutes(time: string): number {
    const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(time);
    const hours = match ? Number(match[1]) : Number.NaN;
    const minutes = match ? Number(match[2]) : Number.NaN;
    if (!(hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59)) {
        throw new Error(`parseTimeToMinutes: invalid time "${time}"`);
    }
    return hours * 60 + minutes;
}

/**
 * The UTC instant of `date` at `startTime` in the market zone.
 *
 * @param input - {@link OccurrenceStartInstantInput}.
 * @returns The instant.
 */
export function occurrenceStartInstant({ date, startTime }: OccurrenceStartInstantInput): Date {
    const midnight = getUtcInstantForLocalMidnight({ date, timeZone: MARKET_TIMEZONE });
    return new Date(midnight.getTime() + parseTimeToMinutes(startTime) * MS_PER_MINUTE);
}

/** Adds whole calendar days to a `YYYY-MM-DD` date (UTC-anchored arithmetic). */
function addDays({ date, days }: { readonly date: string; readonly days: number }): string {
    const anchor = new Date(
        Date.UTC(
            Number(date.slice(0, 4)),
            Number(date.slice(5, 7)) - 1,
            Number(date.slice(8, 10)) + days
        )
    );
    return anchor.toISOString().slice(0, 10);
}

/** Weekday (Sunday = 0) of a `YYYY-MM-DD` calendar date. */
function weekdayOf(date: string): number {
    return new Date(
        Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
    ).getUTCDay();
}

/**
 * Next occurrence of a venue event that starts strictly after `from`.
 *
 * - `once`: its `date` when `date + startTime > from`, else `null`.
 * - `weekly`: the next day with that `weekday` whose start is after `from`
 *   (today counts only while its start is still ahead).
 *
 * @param input - {@link ComputeNextOccurrenceInput}.
 * @returns The occurrence, or `null` when there is none (past one-off, or a
 *   row missing the field its recurrence needs).
 *
 * @example
 * ```ts
 * computeNextOccurrence({
 *   recurrence: 'once', date: '2026-12-25', weekday: null,
 *   startTime: '22:00', from: new Date('2026-12-20T15:00:00Z')
 * }); // { date: '2026-12-25', startsAt: 2026-12-26T01:00:00.000Z }
 * ```
 */
export function computeNextOccurrence({
    recurrence,
    date,
    weekday,
    startTime,
    from
}: ComputeNextOccurrenceInput): VenueEventOccurrence | null {
    if (recurrence === 'once') {
        if (!date) return null;
        const startsAt = occurrenceStartInstant({ date, startTime });
        return startsAt.getTime() > from.getTime() ? { date, startsAt } : null;
    }
    if (weekday === null || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return null;
    const today = getLocalDateString({ instant: from, timeZone: MARKET_TIMEZONE });
    for (let offset = 0; offset <= 7; offset += 1) {
        const candidate = addDays({ date: today, days: offset });
        if (weekdayOf(candidate) !== weekday) continue;
        const startsAt = occurrenceStartInstant({ date: candidate, startTime });
        if (startsAt.getTime() > from.getTime()) return { date: candidate, startsAt };
    }
    return null;
}
