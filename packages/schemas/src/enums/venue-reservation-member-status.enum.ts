/**
 * Venue Reservation Member Status Enum
 *
 * Lifecycle of one member of a named group reservation (HOS-2277). The organizer
 * is NOT a member: they own the reservation and count inside `party_size`.
 *
 * ```
 *  CONFIRMED --leave--> LEFT
 *      +--venue cancels the reservation--> CANCELLED_BY_VENUE
 *      +--organizer cancels the reservation--> CANCELLED_BY_ORGANIZER
 * ```
 *
 * Only `CONFIRMED` members hold a seat. There is no `CHECKED_IN`: a member has no
 * pass of their own (owner decision D3, the QR belongs to HOS-2276).
 */
export enum VenueReservationMemberStatusEnum {
    /** Joined through the invite link and still going. Holds a seat. */
    CONFIRMED = 'CONFIRMED',
    /** The member left the group on their own. Terminal. */
    LEFT = 'LEFT',
    /** The venue cancelled the reservation. Terminal. */
    CANCELLED_BY_VENUE = 'CANCELLED_BY_VENUE',
    /** The organizer cancelled the reservation. Terminal. */
    CANCELLED_BY_ORGANIZER = 'CANCELLED_BY_ORGANIZER'
}
