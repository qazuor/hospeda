/**
 * time.ts
 *
 * Pure date and time rules of venue reservations (HOS-2275). No I/O, no clock:
 * every function takes `now` so the tests need no fake timers.
 *
 * ## One zone, no DST
 *
 * A reservation's date and time are read in `America/Argentina/Buenos_Aires`
 * (`VENUE_RESERVATION_TIME_ZONE`). That zone has been a fixed UTC-03:00 since
 * 2009, with no daylight saving, so the arrival INSTANT is computed with the
 * constant offset {@link AR_UTC_OFFSET} and no timezone database. If Argentina
 * ever reintroduces DST this module is the single place to change.
 *
 * ## Service date vs calendar date (R-6)
 *
 * `reservation_date` is the date the night STARTS. A night that crosses
 * midnight (a nightlife shift 22:00 to 04:00) keeps ONE service date, and an
 * arrival time after midnight belongs to the NEXT calendar day of it. When the
 * venue has its opening hours loaded we resolve that from the shift (a time
 * that falls in the wrapping shift's after-midnight part is `service date + 1
 * day`); with no hours loaded the time is read on the service date itself.
 *
 * From the arrival instant:
 *
 * - "2 hours before" (guest cancel cutoff) is `arrival - 2h`.
 * - "1 hour before" (request expiry) is `arrival - 1h`.
 *
 * @module venue-reservation/time
 */

import {
    type OpeningHours,
    VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS,
    VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS,
    VENUE_RESERVATION_MAX_LEAD_DAYS,
    VENUE_RESERVATION_MIN_LEAD_HOURS,
    VENUE_RESERVATION_RESPONSE_WINDOW_HOURS,
    VENUE_RESERVATION_RETENTION_DAYS
} from '@repo/schemas';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Fixed UTC offset of Buenos Aires (no daylight saving since 2009). */
export const AR_UTC_OFFSET = '-03:00';
const AR_UTC_OFFSET_MS = -3 * HOUR_MS;

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** Minutes since midnight of an `HH:MM` string (`24:00` is 1440). */
function toMinutes(value: string): number {
    const [h, m] = value.split(':');
    return Number(h) * 60 + Number(m);
}

/** Adds whole days to a `YYYY-MM-DD` date, in UTC arithmetic (no zone drift). */
export function addDaysToDate({
    date,
    days
}: {
    readonly date: string;
    readonly days: number;
}): string {
    const base = new Date(`${date}T00:00:00Z`);
    return new Date(base.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Result of resolving the arrival instant of a reservation. */
export type ArrivalResolution =
    | { readonly ok: true; readonly arrival: Date }
    | { readonly ok: false; readonly reason: 'OUTSIDE_OPENING_HOURS' };

/**
 * Resolves the instant a guest is expected, from the service date and the
 * requested time, validating it against the venue's opening hours when loaded.
 *
 * With hours loaded the day of the SERVICE date must be open and the time must
 * fall in one of its shifts: in `[open, close)` on the same day (or from `open`
 * on a wrapping shift), or before `close` of a wrapping shift (the part after
 * midnight, which moves the instant to the next calendar day). Anything else is
 * `OUTSIDE_OPENING_HOURS`.
 *
 * @param params.reservationDate - Service date, `YYYY-MM-DD`.
 * @param params.reservationTime - Requested arrival, `HH:MM`.
 * @param params.openingHours - The venue's weekly hours, or `null` when not loaded.
 */
export function resolveArrival({
    reservationDate,
    reservationTime,
    openingHours
}: {
    readonly reservationDate: string;
    readonly reservationTime: string;
    readonly openingHours?: OpeningHours | null;
}): ArrivalResolution {
    const sameDay = (): ArrivalResolution => ({
        ok: true,
        arrival: new Date(`${reservationDate}T${reservationTime}:00${AR_UTC_OFFSET}`)
    });
    if (!openingHours?.days) return sameDay();

    const weekday = WEEKDAY_KEYS[new Date(`${reservationDate}T00:00:00Z`).getUTCDay()] ?? 'mon';
    const day = openingHours.days[weekday];
    if (!day || day.closed || day.shifts.length === 0) {
        return { ok: false, reason: 'OUTSIDE_OPENING_HOURS' };
    }

    const time = toMinutes(reservationTime);
    let afterMidnight = false;
    for (const shift of day.shifts) {
        const open = toMinutes(shift.open);
        const close = toMinutes(shift.close);
        const wraps = close <= open;
        if (wraps ? time >= open : time >= open && time < close) return sameDay();
        if (wraps && time < close) afterMidnight = true;
    }
    if (!afterMidnight) return { ok: false, reason: 'OUTSIDE_OPENING_HOURS' };
    return {
        ok: true,
        arrival: new Date(
            `${addDaysToDate({ date: reservationDate, days: 1 })}T${reservationTime}:00${AR_UTC_OFFSET}`
        )
    };
}

/**
 * Tells whether the arrival is inside the fixed booking window: from `now + 2h`
 * to `now + 60 days`, both ends inclusive (OQ-12).
 */
export function isWithinBookingWindow({
    now,
    arrival
}: {
    readonly now: Date;
    readonly arrival: Date;
}): boolean {
    const earliest = now.getTime() + VENUE_RESERVATION_MIN_LEAD_HOURS * HOUR_MS;
    const latest = now.getTime() + VENUE_RESERVATION_MAX_LEAD_DAYS * DAY_MS;
    return arrival.getTime() >= earliest && arrival.getTime() <= latest;
}

/**
 * Computes when an unanswered request expires: the earlier of `requestedAt +
 * 24h` and `arrival - 1h` (OQ-1). No consequence follows the expiry.
 */
export function computeExpiresAt({
    requestedAt,
    arrival
}: {
    readonly requestedAt: Date;
    readonly arrival: Date;
}): Date {
    const byWindow = requestedAt.getTime() + VENUE_RESERVATION_RESPONSE_WINDOW_HOURS * HOUR_MS;
    const byArrival = arrival.getTime() - VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS * HOUR_MS;
    return new Date(Math.min(byWindow, byArrival));
}

/** Tells whether a guest can still cancel: until `arrival - 2h`, inclusive (OQ-2). */
export function canGuestStillCancel({
    now,
    arrival
}: {
    readonly now: Date;
    readonly arrival: Date;
}): boolean {
    return (
        now.getTime() <= arrival.getTime() - VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS * HOUR_MS
    );
}

/** Calendar date (`YYYY-MM-DD`) of an instant in Buenos Aires. */
export function toBuenosAiresDate({ instant }: { readonly instant: Date }): string {
    return new Date(instant.getTime() + AR_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * The latest service date whose PII must already be anonymized at `now`: the
 * Buenos Aires date `now - 90 days` (OQ-3). A reservation of that date, or any
 * earlier one, is due.
 */
export function anonymizationCutoffDate({ now }: { readonly now: Date }): string {
    return addDaysToDate({
        date: toBuenosAiresDate({ instant: now }),
        days: -VENUE_RESERVATION_RETENTION_DAYS
    });
}
