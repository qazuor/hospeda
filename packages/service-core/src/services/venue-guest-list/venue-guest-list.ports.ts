/**
 * Ports of the venue guest list service (HOS-2274).
 *
 * @module services/venue-guest-list/ports
 */

/**
 * Notifier port. Implementations are fire-and-forget safe: a failure never
 * rolls back the entry (the implementation logs it).
 */
export interface VenueGuestListNotifier {
    /** Mail to the tourist on sign-up. */
    confirmed(input: { readonly entryId: string }): Promise<void>;
    /** Mail to the tourist when the venue cancels the entry. */
    cancelledByVenue(input: { readonly entryId: string }): Promise<void>;
    /** Mail to the venue owner when the tourist cancels. */
    cancelledByGuest(input: { readonly entryId: string }): Promise<void>;
}
