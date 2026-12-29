/**
 * @file departure-state.ts
 * @description The departure rules the cached public page re-decides in the
 * browser (HOS-1040). No dependencies, so the page script stays small.
 *
 * @module lib/experience/departure-state
 */

/** Whether a departure has no seat left to ask for. */
export function isDepartureFull({
    status,
    remaining
}: {
    readonly status: string;
    readonly remaining: number | null;
}): boolean {
    return status === 'FULL' || remaining === 0;
}

/** Whether there is at least one upcoming departure and every one is full. */
export function areAllDeparturesFull({
    departures,
    now
}: {
    readonly departures: readonly { readonly startsAt: string; readonly full: boolean }[];
    readonly now: number;
}): boolean {
    const upcoming = departures.filter((item) => Date.parse(item.startsAt) > now);
    return upcoming.length > 0 && upcoming.every((item) => item.full);
}

/** A departure that already started is history: no cancel, no move, no resize. */
export function hasDepartureStarted({
    startsAt,
    now
}: {
    readonly startsAt: string;
    readonly now: number;
}): boolean {
    return Date.parse(startsAt) <= now;
}

/** Today's `MM-DD` on the Argentina calendar. */
export function argentinaMonthDay({ now }: { readonly now: Date }): string {
    // UTC-03:00, no daylight saving.
    return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(5, 10);
}

/** Whether `monthDay` falls inside a yearly season that may cross the year. */
export function isInSeason({
    start,
    end,
    monthDay
}: {
    readonly start: string;
    readonly end: string;
    readonly monthDay: string;
}): boolean {
    return start <= end
        ? monthDay >= start && monthDay <= end
        : monthDay >= start || monthDay <= end;
}
