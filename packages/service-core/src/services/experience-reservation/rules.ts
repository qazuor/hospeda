/**
 * The pure rules of departure reservations (HOS-1040): the state machine, the
 * deadlines and the departure status that follows from its seats. The windows
 * are the venue reservation ones (OQ-4).
 *
 * @module experience-reservation/rules
 */
import {
    type ExperienceReservationStatus,
    VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS,
    VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS,
    VENUE_RESERVATION_MIN_LEAD_HOURS,
    VENUE_RESERVATION_RESPONSE_WINDOW_HOURS
} from '@repo/schemas';

const HOUR_MS = 3_600_000;

/** Actions of the reservation state machine. */
export type ExperienceReservationAction =
    | 'ACCEPT'
    | 'REJECT'
    | 'EXPIRE'
    | 'CANCEL_BY_GUEST'
    | 'CANCEL_BY_OWNER';

/** The one transition table. Terminal states never appear in a `from` list. */
export const EXPERIENCE_RESERVATION_TRANSITIONS: Readonly<
    Record<
        ExperienceReservationAction,
        { from: readonly ExperienceReservationStatus[]; to: ExperienceReservationStatus }
    >
> = {
    ACCEPT: { from: ['REQUESTED'], to: 'CONFIRMED' },
    REJECT: { from: ['REQUESTED'], to: 'REJECTED' },
    EXPIRE: { from: ['REQUESTED'], to: 'EXPIRED' },
    CANCEL_BY_GUEST: { from: ['REQUESTED', 'CONFIRMED'], to: 'CANCELLED_BY_GUEST' },
    CANCEL_BY_OWNER: { from: ['REQUESTED', 'CONFIRMED'], to: 'CANCELLED_BY_OWNER' }
};

/** Whether `action` may start from `status`. */
export function canApplyExperienceReservationAction({
    action,
    status
}: {
    readonly action: ExperienceReservationAction;
    readonly status: ExperienceReservationStatus;
}): boolean {
    return EXPERIENCE_RESERVATION_TRANSITIONS[action].from.includes(status);
}

/** `min(requested + 24 h, start - 1 h)`. */
export function reservationExpiresAt({
    requestedAt,
    startsAt
}: {
    readonly requestedAt: Date;
    readonly startsAt: Date;
}): Date {
    return new Date(
        Math.min(
            requestedAt.getTime() + VENUE_RESERVATION_RESPONSE_WINDOW_HOURS * HOUR_MS,
            startsAt.getTime() - VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS * HOUR_MS
        )
    );
}

/** A request needs the minimum lead time before the outing. */
export function hasBookingLead({ now, startsAt }: { now: Date; startsAt: Date }): boolean {
    return startsAt.getTime() - now.getTime() >= VENUE_RESERVATION_MIN_LEAD_HOURS * HOUR_MS;
}

/** The traveller may cancel until 2 h before the (current) start. */
export function isWithinGuestCancel({ now, startsAt }: { now: Date; startsAt: Date }): boolean {
    return (
        startsAt.getTime() - now.getTime() >= VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS * HOUR_MS
    );
}

/** The status a departure has given its manual mark and its confirmed seats. */
export function departureStatusFor({
    cancelled,
    manuallyFull,
    capacity,
    confirmed
}: {
    readonly cancelled: boolean;
    readonly manuallyFull: boolean;
    readonly capacity: number | null;
    readonly confirmed: number;
}): 'SCHEDULED' | 'FULL' | 'CANCELLED' {
    if (cancelled) return 'CANCELLED';
    if (manuallyFull || (capacity !== null && confirmed >= capacity)) return 'FULL';
    return 'SCHEDULED';
}
