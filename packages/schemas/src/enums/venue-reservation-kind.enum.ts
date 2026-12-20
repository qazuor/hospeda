/**
 * Venue Reservation Kind Enum
 *
 * What a guest asks for when requesting a reservation at a venue (HOS-2275).
 * It is DATA of the reservation, not a bookable resource with its own stock:
 * capacity is a single per-night headcount of the venue (see
 * `venue_reservation_setting.total_capacity`), so a table and a VIP spot draw
 * from the same number.
 *
 * Which kind a venue may receive depends on its business line, not on any
 * configuration: `TABLE` needs the `food` line, `VIP` needs `nightlife`. A bar
 * with both lines offers both. The rule lives in the service
 * (`KIND_NOT_ALLOWED_FOR_BUSINESS_LINE`).
 */
export enum VenueReservationKindEnum {
    /** A regular table. Requires the `food` business line. */
    TABLE = 'TABLE',
    /** A VIP table or box. Requires the `nightlife` business line. */
    VIP = 'VIP'
}
