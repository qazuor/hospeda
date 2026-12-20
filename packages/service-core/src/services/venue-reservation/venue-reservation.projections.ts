/**
 * venue-reservation.projections.ts
 *
 * Maps a stored reservation row onto the two views the API serves (HOS-2275).
 * Both are EXPLICIT field selections, never `...row`: a column added later (an
 * internal flag, the account id) must not leak to a reader until someone adds
 * it here on purpose.
 *
 * @module venue-reservation/projections
 */

import type {
    VenueReservation,
    VenueReservationGuestView,
    VenueReservationOwnerView
} from '@repo/schemas';

/** `HH:MM:SS` (what a `time` column returns) to the `HH:MM` the API speaks. */
export function toReservationClock({ value }: { readonly value: string }): string {
    return value.slice(0, 5);
}

/**
 * The venue's view: what the guest typed, the short code and the no-show count.
 * Never the email nor the account id.
 *
 * @param params.row - The stored reservation.
 * @param params.noShowCount - NO_SHOW rows of this guest at this venue.
 */
export function projectOwnerView({
    row,
    noShowCount
}: {
    readonly row: VenueReservation;
    readonly noShowCount: number;
}): VenueReservationOwnerView {
    return {
        id: row.id,
        venueId: row.venueId,
        kind: row.kind,
        reservationDate: row.reservationDate,
        reservationTime: toReservationClock({ value: row.reservationTime }),
        partySize: row.partySize,
        status: row.status,
        shortCode: row.shortCode,
        requestedAt: row.requestedAt,
        expiresAt: row.expiresAt,
        decidedAt: row.decidedAt,
        decisionNote: row.decisionNote,
        cancelledAt: row.cancelledAt,
        contactName: row.contactName,
        contactPhone: row.contactPhone,
        note: row.note,
        checkedInAt: row.checkedInAt,
        noShowCount
    };
}

/**
 * The guest's own view, with the venue's name and slug for "Mi cuenta".
 *
 * @param params.row - The stored reservation.
 * @param params.venue - The venue's name and slug, when still readable.
 */
export function projectGuestView({
    row,
    venue
}: {
    readonly row: VenueReservation;
    readonly venue: { readonly name: string; readonly slug: string } | null;
}): VenueReservationGuestView {
    return {
        id: row.id,
        venueId: row.venueId,
        kind: row.kind,
        reservationDate: row.reservationDate,
        reservationTime: toReservationClock({ value: row.reservationTime }),
        partySize: row.partySize,
        status: row.status,
        shortCode: row.shortCode,
        requestedAt: row.requestedAt,
        expiresAt: row.expiresAt,
        decidedAt: row.decidedAt,
        decisionNote: row.decisionNote,
        cancelledAt: row.cancelledAt,
        contactName: row.contactName,
        contactPhone: row.contactPhone,
        note: row.note,
        venueName: venue?.name ?? null,
        venueSlug: venue?.slug ?? null
    };
}
