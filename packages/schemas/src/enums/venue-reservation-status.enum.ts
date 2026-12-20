/**
 * Venue Reservation Status Enum
 *
 * Lifecycle of a venue reservation request (HOS-2275, common state machine of
 * HOS-2260 section 6.2). The transition table lives in ONE pure module,
 * `@repo/service-core` `venue-reservation/transitions.ts`.
 *
 * ```
 *  REQUESTED --accept--> CONFIRMED --check-in--> CHECKED_IN
 *      |  |                 |  |
 *      |  +--reject--> REJECTED  +--no-show--> NO_SHOW
 *      |  +--expiry--> EXPIRED   +--cancel (guest|venue)--> CANCELLED_BY_*
 *      +--cancel (guest|venue)--> CANCELLED_BY_*
 * ```
 *
 * Only `REQUESTED`, `CONFIRMED` and `CHECKED_IN` hold people against the
 * venue's nightly capacity ({@link VENUE_RESERVATION_CAPACITY_HOLDING_STATUSES}).
 * Every other state is terminal and never moves again.
 */
export enum VenueReservationStatusEnum {
    /** Asked by the guest, awaiting the venue. Holds its people. */
    REQUESTED = 'REQUESTED',
    /** Accepted by the venue. Holds its people. */
    CONFIRMED = 'CONFIRMED',
    /** Declined by the venue. Terminal, releases its people. */
    REJECTED = 'REJECTED',
    /** Nobody answered in time. Terminal, releases its people. */
    EXPIRED = 'EXPIRED',
    /** Cancelled by the guest (up to 2 hours before). Terminal. */
    CANCELLED_BY_GUEST = 'CANCELLED_BY_GUEST',
    /** Cancelled by the venue. Terminal. */
    CANCELLED_BY_VENUE = 'CANCELLED_BY_VENUE',
    /** The guest showed up, marked by the venue. Terminal for the guest flow. */
    CHECKED_IN = 'CHECKED_IN',
    /** The guest did not show up, marked by hand by the venue. Terminal. */
    NO_SHOW = 'NO_SHOW'
}

/**
 * The statuses whose `party_size` counts against the venue's nightly capacity.
 *
 * A pending request holds its people (owner decision OQ-D) until it is
 * accepted, rejected or expires.
 */
export const VENUE_RESERVATION_CAPACITY_HOLDING_STATUSES = [
    VenueReservationStatusEnum.REQUESTED,
    VenueReservationStatusEnum.CONFIRMED,
    VenueReservationStatusEnum.CHECKED_IN
] as const;
