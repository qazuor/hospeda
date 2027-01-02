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

import {
    type VenueReservation,
    type VenueReservationGuestView,
    type VenueReservationOwnerView,
    VenueReservationStatusEnum
} from '@repo/schemas';
import { formatArgentinePhone } from '@repo/utils/phone';

/** `HH:MM:SS` (what a `time` column returns) to the `HH:MM` the API speaks. */
export function toReservationClock({ value }: { readonly value: string }): string {
    return value.slice(0, 5);
}

/**
 * The venue's view: what the guest typed, the short code and the no-show count.
 * Never the email nor the account id.
 *
 * @param params.row - The stored reservation.
 * @param params.noShowCount - NO_SHOW rows of this guest at this venue, this one included.
 *   The view reports only the OTHERS, so a row never counts itself (P-058).
 */
export function projectOwnerView({
    row,
    noShowCount,
    confirmedMembers = 0
}: {
    readonly row: VenueReservation;
    readonly noShowCount: number;
    /** CONFIRMED members of the group, the organizer NOT included. */
    readonly confirmedMembers?: number;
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
        contactPhoneDisplay: row.contactPhone
            ? formatArgentinePhone({ phone: row.contactPhone })
            : null,
        note: row.note,
        checkedInAt: row.checkedInAt,
        noShowCount: Math.max(0, noShowCount - (row.status === 'NO_SHOW' ? 1 : 0)),
        // "7 de 12 confirmados": the organizer counts as confirmed. Only counts and
        // the group name leave here, never a member's name, id or email (AC-11).
        group: row.groupName
            ? { name: row.groupName, confirmed: confirmedMembers + 1, size: row.partySize }
            : null,
        isBirthday: row.isBirthday === true,
        birthday: row.birthdayBenefitSnapshot
            ? {
                  titleI18n: row.birthdayBenefitSnapshot.titleI18n,
                  descriptionI18n: row.birthdayBenefitSnapshot.descriptionI18n,
                  requiresId: row.birthdayBenefitSnapshot.requiresId
              }
            : null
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
    venue,
    members = []
}: {
    readonly row: VenueReservation;
    readonly venue: { readonly name: string; readonly slug: string } | null;
    /** The group's CONFIRMED members; only their display names are read. */
    readonly members?: readonly { readonly displayName: string | null }[];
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
        venueSlug: venue?.slug ?? null,
        // The link is shown only while the reservation is CONFIRMED and the
        // organizer has not closed it. Members are display names, nothing else.
        group: row.groupName
            ? {
                  name: row.groupName,
                  inviteToken:
                      row.status === VenueReservationStatusEnum.CONFIRMED &&
                      !row.groupInviteClosedAt
                          ? (row.groupInviteToken ?? null)
                          : null,
                  linkClosed: Boolean(row.groupInviteClosedAt),
                  members: members.map((member) => ({ displayName: member.displayName }))
              }
            : null,
        isBirthday: row.isBirthday === true
    };
}
