/**
 * Pure rules of the venue guest list (HOS-2274): entry transitions, the
 * occurrence clock (closing hour, cancellation cutoff, weekly window) and the
 * capacity check. No I/O, no clock reads: `now` is always injected.
 *
 * Times are compared as "naive" minutes of the venue's local wall clock
 * (Argentina has no DST), the same zone the agenda lifecycle uses.
 *
 * @module services/venue-guest-list/transitions
 */
import {
    getVenueEventZonedNow,
    VENUE_GUEST_LIST_CANCEL_CUTOFF_MINUTES,
    VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS,
    type VenueGuestEntryStatus,
    VenueGuestEntryStatusEnum,
    type VenueGuestListMarkAction
} from '@repo/schemas';

/** An action on an entry: a venue mark or the guest's own cancel. */
export type VenueGuestEntryAction = VenueGuestListMarkAction | 'guest_cancel';

/**
 * Transition table. A missing pair is an illegal transition.
 * `NO_SHOW` and the cancelled states are terminal.
 */
const TRANSITIONS: Readonly<
    Record<VenueGuestEntryAction, Partial<Record<VenueGuestEntryStatus, VenueGuestEntryStatus>>>
> = {
    check_in: { [VenueGuestEntryStatusEnum.CONFIRMED]: VenueGuestEntryStatusEnum.CHECKED_IN },
    no_show: {
        [VenueGuestEntryStatusEnum.CONFIRMED]: VenueGuestEntryStatusEnum.NO_SHOW,
        [VenueGuestEntryStatusEnum.CHECKED_IN]: VenueGuestEntryStatusEnum.NO_SHOW
    },
    cancel: { [VenueGuestEntryStatusEnum.CONFIRMED]: VenueGuestEntryStatusEnum.CANCELLED_BY_VENUE },
    guest_cancel: {
        [VenueGuestEntryStatusEnum.CONFIRMED]: VenueGuestEntryStatusEnum.CANCELLED_BY_GUEST
    }
};

/**
 * Next status of an entry after an action, or `null` when the transition is illegal.
 *
 * @param input.status - Current status.
 * @param input.action - What is being done.
 */
export function nextEntryStatus(input: {
    readonly status: VenueGuestEntryStatus;
    readonly action: VenueGuestEntryAction;
}): VenueGuestEntryStatus | null {
    return TRANSITIONS[input.action][input.status] ?? null;
}

/** Whether a status holds places of the capacity. */
export function isActiveStatus(status: VenueGuestEntryStatus): boolean {
    return (
        status === VenueGuestEntryStatusEnum.CONFIRMED ||
        status === VenueGuestEntryStatusEnum.CHECKED_IN
    );
}

const MS_PER_MINUTE = 60_000;

/** `YYYY-MM-DD` + `HH:MM` as minutes since the epoch on the naive wall clock. */
export function naiveMinutes(input: { readonly date: string; readonly time: string }): number {
    const [y = 0, mo = 1, d = 1] = input.date.split('-').map(Number);
    const [h = 0, mi = 0] = input.time.slice(0, 5).split(':').map(Number);
    return Date.UTC(y, mo - 1, d, h, mi) / MS_PER_MINUTE;
}

/** Day of week (0 = Sunday) of a `YYYY-MM-DD`. */
export function weekdayOf(date: string): number {
    const [y = 0, mo = 1, d = 1] = date.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

/** Adds whole days to a `YYYY-MM-DD`. */
export function addDaysTo(input: { readonly date: string; readonly days: number }): string {
    const [y = 0, mo = 1, d = 1] = input.date.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, d + input.days)).toISOString().slice(0, 10);
}

/** The event fields the occurrence rules read. */
export interface GuestListEventTiming {
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
    readonly startTime: string;
    readonly isActive: boolean;
}

/** Why a requested date is not an occurrence of the event, or `null` when it is. */
export type DateAdmission = 'OK' | 'NOT_AN_OCCURRENCE' | 'OUT_OF_WINDOW';

/**
 * Whether `date` is an occurrence of the event that may be signed up to.
 *
 * - `once`: the date must be the event's own date.
 * - `weekly`: the weekday must match, and the date must be within the next
 *   {@link VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS} days (today included). A past
 *   weekly date is `OK` here: it is the closing rule that refuses it.
 */
export function admitOccurrenceDate(input: {
    readonly event: GuestListEventTiming;
    readonly date: string;
    readonly now: Date;
}): DateAdmission {
    const { event, date } = input;
    if (event.recurrence === 'once') {
        return event.date === date ? 'OK' : 'NOT_AN_OCCURRENCE';
    }
    if (event.weekday === null || weekdayOf(date) !== event.weekday) return 'NOT_AN_OCCURRENCE';
    const today = getVenueEventZonedNow({ now: input.now }).date;
    const last = addDaysTo({ date: today, days: VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS });
    return date > last ? 'OUT_OF_WINDOW' : 'OK';
}

/** Naive-minute start of an occurrence. */
export function occurrenceStartMinutes(input: {
    readonly date: string;
    readonly startTime: string;
}): number {
    return naiveMinutes({ date: input.date, time: input.startTime });
}

/**
 * The closing moment of an occurrence as an ISO instant (Argentina is UTC-3, no DST)
 * for the public status. Derived from the same naive minutes the rules use.
 */
export function closesAtIso(input: {
    readonly date: string;
    readonly startTime: string;
    readonly closesBeforeStartMinutes: number;
}): string {
    const minutes =
        occurrenceStartMinutes(input) - input.closesBeforeStartMinutes + 3 * 60; /* UTC-3 */
    return new Date(minutes * MS_PER_MINUTE).toISOString();
}

/** Naive "now" of the venue wall clock, in minutes. */
export function nowMinutes(now: Date): number {
    const zoned = getVenueEventZonedNow({ now });
    return naiveMinutes({ date: zoned.date, time: zoned.time });
}

/** Why a sign-up is refused on closing grounds, or `null` when the list is open. */
export function closedReason(input: {
    readonly isListOpen: boolean;
    readonly eventIsActive: boolean;
    readonly date: string;
    readonly startTime: string;
    readonly closesBeforeStartMinutes: number;
    readonly now: Date;
}): 'MANUAL' | 'INACTIVE' | 'HOUR' | null {
    if (!input.isListOpen) return 'MANUAL';
    if (!input.eventIsActive) return 'INACTIVE';
    const closing = occurrenceStartMinutes(input) - input.closesBeforeStartMinutes;
    return nowMinutes(input.now) >= closing ? 'HOUR' : null;
}

/**
 * Whether the guest may still cancel: up to
 * {@link VENUE_GUEST_LIST_CANCEL_CUTOFF_MINUTES} before the occurrence start
 * (owner decision 16/11 #18), boundary inclusive.
 */
export function canGuestCancel(input: {
    readonly date: string;
    readonly startTime: string;
    readonly now: Date;
}): boolean {
    return (
        nowMinutes(input.now) <=
        occurrenceStartMinutes(input) - VENUE_GUEST_LIST_CANCEL_CUTOFF_MINUTES
    );
}

/**
 * Whether an entry of `partySize` people fits: capacity counts PEOPLE, so the
 * sum of the active party sizes plus the new one must not exceed it.
 */
export function fitsCapacity(input: {
    readonly activePeople: number;
    readonly partySize: number;
    readonly capacity: number;
}): boolean {
    return input.activePeople + input.partySize <= input.capacity;
}
