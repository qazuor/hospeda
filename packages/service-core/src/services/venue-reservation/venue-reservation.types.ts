/**
 * venue-reservation.types.ts
 *
 * Shared types of the venue reservation service (HOS-2275).
 *
 * @module venue-reservation/types
 */

import type {
    VenueReservation,
    VenueReservationGuestView,
    VenueReservationOwnerView
} from '@repo/schemas';

/** The slice of a venue the reservation flows (and their notifications) need. */
export interface VenueReservationVenueRef {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    /** The owner account: the recipient of the "new request" email. */
    readonly ownerId: string;
}

/** A reservation row together with the venue it belongs to. */
export interface VenueReservationWithVenue {
    readonly reservation: VenueReservation;
    readonly venue: VenueReservationVenueRef;
}

/**
 * A group member whose seat a cancellation released. The API layer emails each
 * one; nothing of the panel or the guest view carries these ids.
 */
export interface VenueReservationAffectedMember {
    readonly userId: string;
    readonly displayName: string | null;
}

/** An owner-side transition's result: the row, its venue and the panel view of it. */
export interface VenueReservationOwnerResult extends VenueReservationWithVenue {
    /** The reservation as the venue's panel reads it (never the email). */
    readonly ownerView: VenueReservationOwnerView;
    /** Members moved out of the group by a cancel (HOS-2277); empty otherwise. */
    readonly affectedMembers: readonly VenueReservationAffectedMember[];
}

/** A guest-side result: the row, its venue and the guest's own view of it. */
export interface VenueReservationGuestResult extends VenueReservationWithVenue {
    /** The reservation as the guest reads it in "Mi cuenta". */
    readonly guestView: VenueReservationGuestView;
    /** Members moved out of the group by a cancel (HOS-2277); empty otherwise. */
    readonly affectedMembers: readonly VenueReservationAffectedMember[];
}

/** Result of one expiry sweep. */
export interface ExpireOverdueResult {
    /** The reservations this run moved to `EXPIRED`, with their venues. */
    readonly expired: readonly VenueReservationWithVenue[];
}

/** Result of one retention sweep. */
export interface AnonymizeOverdueResult {
    /** How many rows had their name, phone and note blanked. */
    readonly anonymized: number;
    /** Service dates on or before this one were due (`YYYY-MM-DD`). */
    readonly cutoffDate: string;
}

/** A day of the venue's panel. */
export interface VenueReservationDayList {
    readonly date: string;
    readonly items: readonly VenueReservationOwnerView[];
    /** How many of the day's reservations are still `REQUESTED`. */
    readonly pendingCount: number;
    /** Every date from today (Argentina) on with `REQUESTED` rows, soonest first. */
    readonly pendingByDate: readonly { readonly date: string; readonly count: number }[];
}

/** A guest's own reservations. */
export interface VenueReservationGuestList {
    readonly items: readonly VenueReservationGuestView[];
}
