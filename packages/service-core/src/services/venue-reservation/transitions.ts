/**
 * transitions.ts
 *
 * The venue reservation state machine, as ONE pure table (HOS-2275, common
 * machine of HOS-2260 section 6.2).
 *
 * Every transition of the service reads this table and nothing else, so the
 * allowed moves cannot drift between `accept`, the expiry cron and the tests.
 * Terminal states never appear in a `from` list: they never move again.
 *
 * Adding a state or an action later (groups, birthdays) is one row here plus
 * its test row; nothing in the service re-states the rules.
 *
 * @module venue-reservation/transitions
 */

import { VenueReservationStatusEnum as Status } from '@repo/schemas';

/** An action that moves a reservation from one status to another. */
export const VENUE_RESERVATION_ACTIONS = [
    'ACCEPT',
    'REJECT',
    'EXPIRE',
    'CANCEL_BY_GUEST',
    'CANCEL_BY_VENUE',
    'CHECK_IN',
    'MARK_NO_SHOW'
] as const;

/** An action of the venue reservation state machine. */
export type VenueReservationAction = (typeof VENUE_RESERVATION_ACTIONS)[number];

/** One row of the table: where the action may start and where it ends. */
export interface VenueReservationTransition {
    readonly from: readonly Status[];
    readonly to: Status;
}

/**
 * The transition table.
 *
 * - `ACCEPT`, `REJECT` and `EXPIRE` answer a pending request.
 * - Either side may cancel a request or a confirmed reservation. A cancelled
 *   one is terminal.
 * - `CHECK_IN` and `MARK_NO_SHOW` close a confirmed reservation. `MARK_NO_SHOW`
 *   is always manual (OQ-8): nothing here ever derives it.
 */
export const VENUE_RESERVATION_TRANSITIONS: Readonly<
    Record<VenueReservationAction, VenueReservationTransition>
> = {
    ACCEPT: { from: [Status.REQUESTED], to: Status.CONFIRMED },
    REJECT: { from: [Status.REQUESTED], to: Status.REJECTED },
    EXPIRE: { from: [Status.REQUESTED], to: Status.EXPIRED },
    CANCEL_BY_GUEST: {
        from: [Status.REQUESTED, Status.CONFIRMED],
        to: Status.CANCELLED_BY_GUEST
    },
    CANCEL_BY_VENUE: {
        from: [Status.REQUESTED, Status.CONFIRMED],
        to: Status.CANCELLED_BY_VENUE
    },
    CHECK_IN: { from: [Status.CONFIRMED], to: Status.CHECKED_IN },
    MARK_NO_SHOW: { from: [Status.CONFIRMED], to: Status.NO_SHOW }
};

/**
 * Tells whether an action may be applied to a reservation in `status`.
 *
 * @param params.action - The action.
 * @param params.status - The reservation's current status.
 * @returns `true` when the table lists `status` as a valid start.
 */
export function canApplyVenueReservationAction({
    action,
    status
}: {
    readonly action: VenueReservationAction;
    readonly status: Status;
}): boolean {
    return VENUE_RESERVATION_TRANSITIONS[action].from.includes(status);
}
