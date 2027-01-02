/**
 * @file reservation-view.ts
 * @description Pure view rules of venue table and VIP reservations (HOS-2275):
 * the shapes the web reads, the booking window, the guest's 2 hour cancel
 * cutoff, the owner's per-status actions and the stable API reasons.
 *
 * Nothing here touches the network or the clock: every function takes `now`.
 * The API stays the authority for every rule; these helpers only decide what to
 * offer so a button is not shown that the API would refuse.
 *
 * @module lib/venue-reservations/reservation-view
 */

import {
    isVenueReservationReason,
    VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS,
    VENUE_RESERVATION_MAX_LEAD_DAYS,
    VENUE_RESERVATION_MIN_LEAD_HOURS,
    VENUE_RESERVATION_REASONS,
    type VenueReservationReason
} from '@repo/schemas';
import type { StatusTone } from '@/components/account/ui/status-tone';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Buenos Aires is a fixed UTC-03:00 (no daylight saving since 2009). */
const AR_OFFSET_HOURS = 3;

/** Every status of a reservation, as the API writes it. */
export const RESERVATION_STATUSES = [
    'REQUESTED',
    'CONFIRMED',
    'REJECTED',
    'EXPIRED',
    'CANCELLED_BY_GUEST',
    'CANCELLED_BY_VENUE',
    'CHECKED_IN',
    'NO_SHOW'
] as const;

/** A reservation status. */
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** The kinds a guest can book. */
export type ReservationKind = 'TABLE' | 'VIP';

/** A reservation as its GUEST reads it (JSON: dates travel as strings). */
export interface GuestReservation {
    readonly id: string;
    readonly venueId: string;
    readonly kind: ReservationKind;
    readonly reservationDate: string;
    readonly reservationTime: string;
    readonly partySize: number;
    readonly status: ReservationStatus;
    readonly shortCode: string;
    readonly requestedAt: string;
    readonly expiresAt: string;
    readonly decisionNote: string | null;
    readonly note: string | null;
    readonly venueName: string | null;
    readonly venueSlug: string | null;
    /** HOS-2277: the named group as its organizer reads it; `null` for an ordinary booking. */
    readonly group?: GuestReservationGroup | null;
    /** HOS-2278: the booking was flagged as a birthday. */
    readonly isBirthday?: boolean;
}

/** The group of a reservation as its ORGANIZER reads it: names only, never an id. */
export interface GuestReservationGroup {
    readonly name: string;
    /** Present only while the reservation is CONFIRMED and the link is open. */
    readonly inviteToken: string | null;
    readonly linkClosed: boolean;
    readonly members: readonly { readonly displayName: string | null }[];
}

/** The group of a reservation as the VENUE reads it: a count, never a name or an id. */
export interface OwnerReservationGroup {
    readonly name: string;
    /** Members who confirmed, the organizer included. */
    readonly confirmed: number;
    /** People the reservation holds. */
    readonly size: number;
}

/** The benefit promised when the reservation was requested (a snapshot, never the live benefit). */
export interface OwnerReservationBirthday {
    readonly titleI18n: { readonly es?: string; readonly en?: string; readonly pt?: string };
    readonly descriptionI18n: { readonly es?: string; readonly en?: string; readonly pt?: string };
    readonly requiresId: boolean;
}

/**
 * A reservation as the VENUE's panel reads it. It carries no email and no
 * account id: the venue only knows what the guest typed for the booking.
 */
export interface OwnerReservation {
    readonly id: string;
    readonly kind: ReservationKind;
    readonly reservationDate: string;
    readonly reservationTime: string;
    readonly partySize: number;
    readonly status: ReservationStatus;
    readonly shortCode: string;
    readonly contactName: string | null;
    readonly contactPhone: string | null;
    /** `contactPhone` grouped for reading; absent when an older API answers. */
    readonly contactPhoneDisplay?: string | null;
    readonly note: string | null;
    readonly decisionNote: string | null;
    readonly noShowCount: number;
    /** HOS-2277: the named group, or `null`/absent for an ordinary reservation. */
    readonly group?: OwnerReservationGroup | null;
    /** HOS-2278: the guest flagged the booking as a birthday. */
    readonly isBirthday?: boolean;
    /** HOS-2278: the benefit snapshot, or `null`/absent when none applied. */
    readonly birthday?: OwnerReservationBirthday | null;
}

/** The tone each status paints with. Colour is never the only signal: the word always renders. */
export const RESERVATION_STATUS_TONE: Readonly<Record<ReservationStatus, StatusTone>> = {
    REQUESTED: 'warning',
    CONFIRMED: 'success',
    REJECTED: 'danger',
    EXPIRED: 'neutral',
    CANCELLED_BY_GUEST: 'neutral',
    CANCELLED_BY_VENUE: 'danger',
    CHECKED_IN: 'success',
    NO_SHOW: 'danger'
};

/**
 * Resolves the i18n key of a status word.
 *
 * @param params.status - A reservation status.
 * @returns e.g. `venue.reservations.status.CONFIRMED`.
 */
export function reservationStatusKey({ status }: { readonly status: string }): string {
    return `venue.reservations.status.${status}`;
}

/** An owner action over a reservation, named like its API sub-route. */
export type OwnerAction = 'accept' | 'reject' | 'cancel' | 'check-in' | 'no-show';

/** Actions that ask for an optional reason before they run. */
export const OWNER_ACTIONS_WITH_REASON: readonly OwnerAction[] = ['reject', 'cancel'];

/**
 * The actions the panel offers for a status, in display order: a pending request
 * is answered, a confirmed one is closed (attended or not) or cancelled, and
 * every other status is final. The API also lets a pending request be cancelled,
 * but the panel does not offer it: beside «reject» it only confused (P-234).
 *
 * @param params.status - The reservation status.
 */
export function ownerActionsFor({
    status
}: {
    readonly status: ReservationStatus;
}): readonly OwnerAction[] {
    if (status === 'REQUESTED') return ['accept', 'reject'];
    if (status === 'CONFIRMED') return ['check-in', 'no-show', 'cancel'];
    return [];
}

/**
 * Arrival instant of a reservation, read on its service date in Buenos Aires.
 * A night that crosses midnight is approximated by the service date: the API
 * recomputes it with the venue's hours, so this only decides what to offer.
 *
 * @param params.date - `YYYY-MM-DD`.
 * @param params.time - `HH:MM`.
 * @returns Milliseconds since the epoch.
 */
export function arrivalInstantMs({
    date,
    time
}: {
    readonly date: string;
    readonly time: string;
}): number {
    return Date.parse(`${date}T${time.slice(0, 5)}:00-0${AR_OFFSET_HOURS}:00`);
}

/**
 * Whether the guest may still cancel: only an open reservation (pending or
 * confirmed) and only until 2 hours before the arrival. The API answers 409
 * `TOO_LATE_TO_CANCEL` when this guess is wrong, and the UI handles that too.
 *
 * @param params.reservation - The reservation.
 * @param params.now - The current time.
 */
export function canGuestCancel({
    reservation,
    now
}: {
    readonly reservation: Pick<GuestReservation, 'status' | 'reservationDate' | 'reservationTime'>;
    readonly now: Date;
}): boolean {
    if (reservation.status !== 'REQUESTED' && reservation.status !== 'CONFIRMED') return false;
    const cutoff =
        arrivalInstantMs({ date: reservation.reservationDate, time: reservation.reservationTime }) -
        VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS * HOUR_MS;
    return now.getTime() < cutoff;
}

/** `YYYY-MM-DD` of an instant, read in Buenos Aires. */
export function arDateOf({ instant }: { readonly instant: Date }): string {
    return new Date(instant.getTime() - AR_OFFSET_HOURS * HOUR_MS).toISOString().slice(0, 10);
}

/**
 * The first and last service date a guest can ask for: from 2 hours from now to
 * 60 days ahead (owner decision OQ-12).
 *
 * @param params.now - The current time.
 */
export function bookingWindow({ now }: { readonly now: Date }): {
    readonly min: string;
    readonly max: string;
} {
    return {
        min: arDateOf({
            instant: new Date(now.getTime() + VENUE_RESERVATION_MIN_LEAD_HOURS * HOUR_MS)
        }),
        max: arDateOf({
            instant: new Date(now.getTime() + VENUE_RESERVATION_MAX_LEAD_DAYS * DAY_MS)
        })
    };
}

/**
 * Whether a date typed by the guest is inside the booking window.
 *
 * @param params.date - `YYYY-MM-DD`, or an empty string.
 * @param params.now - The current time.
 */
export function isDateInBookingWindow({
    date,
    now
}: {
    readonly date: string;
    readonly now: Date;
}): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const { min, max } = bookingWindow({ now });
    return date >= min && date <= max;
}

/** One group of the owner's day list: the reservations that arrive at one time. */
export interface ArrivalGroup {
    readonly time: string;
    readonly items: readonly OwnerReservation[];
}

/**
 * Groups a service day by requested arrival time, earliest first. Inside a
 * group the order is the one the API sent.
 *
 * @param params.items - The reservations of one day.
 */
export function groupByArrivalTime({
    items
}: {
    readonly items: readonly OwnerReservation[];
}): readonly ArrivalGroup[] {
    const groups = new Map<string, OwnerReservation[]>();
    for (const item of items) {
        const time = item.reservationTime.slice(0, 5);
        const bucket = groups.get(time);
        if (bucket) bucket.push(item);
        else groups.set(time, [item]);
    }
    return [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([time, bucketItems]) => ({ time, items: bucketItems }));
}

/**
 * Reads the stable reason out of an API error, wherever the API put it: the
 * top-level `reason` or `details.reason`. Anything that is not one of the
 * published reasons is ignored.
 *
 * @param params.error - The API error of a failed call.
 */
export function readReservationReason({
    error
}: {
    readonly error: { readonly reason?: string; readonly details?: unknown } | null | undefined;
}): VenueReservationReason | null {
    if (!error) return null;
    if (isVenueReservationReason(error.reason)) return error.reason;
    const details = error.details;
    if (details && typeof details === 'object' && 'reason' in details) {
        const nested = (details as { readonly reason?: unknown }).reason;
        if (isVenueReservationReason(nested)) return nested;
    }
    return null;
}

/** Whether an API error means the guest waited too long to cancel. */
export function isTooLateToCancel({
    error
}: {
    readonly error: { readonly reason?: string; readonly details?: unknown } | null | undefined;
}): boolean {
    return readReservationReason({ error }) === VENUE_RESERVATION_REASONS.TOO_LATE_TO_CANCEL;
}

/**
 * Moves a `YYYY-MM-DD` service date by whole days (UTC arithmetic, no zone drift).
 *
 * @param params.date - The date to move.
 * @param params.days - Days to add (negative goes back).
 */
export function shiftServiceDate({
    date,
    days
}: {
    readonly date: string;
    readonly days: number;
}): string {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
