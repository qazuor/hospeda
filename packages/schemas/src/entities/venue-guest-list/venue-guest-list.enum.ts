/**
 * Enums of the venue guest list (HOS-2274).
 *
 * Declared next to the entity rather than in `enums/`: they describe one table
 * and have no cross-entity consumer (the same position `VenueEventRecurrenceSchema`
 * takes).
 *
 * @module entities/venue-guest-list/venue-guest-list.enum
 */
import { z } from 'zod';

/**
 * Lifecycle of one guest-list entry. Mirrors `venue_guest_entry_status`.
 *
 * There is no `REQUESTED`: a sign-up on an open list with room is `CONFIRMED`
 * on the spot (owner decision 2026-11-16, HOS-2260 OQ-1).
 *
 * - `CONFIRMED`: signed up, counts against the capacity.
 * - `CANCELLED_BY_GUEST` / `CANCELLED_BY_VENUE`: terminal, frees the places.
 * - `CHECKED_IN`: the venue marked the guest as arrived; still counts.
 * - `NO_SHOW`: the venue marked the guest as absent, by hand only.
 */
export enum VenueGuestEntryStatusEnum {
    CONFIRMED = 'CONFIRMED',
    CANCELLED_BY_GUEST = 'CANCELLED_BY_GUEST',
    CANCELLED_BY_VENUE = 'CANCELLED_BY_VENUE',
    CHECKED_IN = 'CHECKED_IN',
    NO_SHOW = 'NO_SHOW'
}

/** Zod schema of {@link VenueGuestEntryStatusEnum}. */
export const VenueGuestEntryStatusSchema = z.nativeEnum(VenueGuestEntryStatusEnum, {
    error: () => ({ message: 'zodError.venue.guestList.status.invalid' })
});
/** Status of a guest-list entry. */
export type VenueGuestEntryStatus = z.infer<typeof VenueGuestEntryStatusSchema>;

/** Statuses that hold places of the capacity and block a second sign-up. */
export const VENUE_GUEST_ACTIVE_STATUSES = [
    VenueGuestEntryStatusEnum.CONFIRMED,
    VenueGuestEntryStatusEnum.CHECKED_IN
] as const;

/**
 * Machine-readable reasons carried in `error.details.reason` of the guest-list
 * routes (error contract: the `code` is generic, the reason tells the cases apart).
 */
export enum VenueGuestListErrorReasonEnum {
    LIST_FULL = 'LIST_FULL',
    LIST_CLOSED = 'LIST_CLOSED',
    ALREADY_REGISTERED = 'ALREADY_REGISTERED',
    EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED',
    EVENT_HAS_ACTIVE_ENTRIES = 'EVENT_HAS_ACTIVE_ENTRIES'
}

/** Zod schema of {@link VenueGuestListErrorReasonEnum}. */
export const VenueGuestListErrorReasonSchema = z.nativeEnum(VenueGuestListErrorReasonEnum, {
    error: () => ({ message: 'zodError.venue.guestList.errorReason.invalid' })
});
/** Reason of a guest-list refusal. */
export type VenueGuestListErrorReason = z.infer<typeof VenueGuestListErrorReasonSchema>;

/** What the venue can do to one entry from the panel. */
export const VenueGuestListMarkActionSchema = z.enum(['check_in', 'no_show', 'cancel'], {
    message: 'zodError.venue.guestList.action.invalid'
});
/** Venue-side action on an entry. */
export type VenueGuestListMarkAction = z.infer<typeof VenueGuestListMarkActionSchema>;
