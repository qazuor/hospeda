/**
 * The seven emails of the venue reservation flow (HOS-2275), in the language of
 * each recipient.
 *
 * WHY THIS LIVES IN `apps/api` AND NOT IN THE SERVICE. The routes and the crons
 * that move a reservation already hold the row, so the service stays free of the
 * notification transport (same split as `host-trade-notifications`).
 *
 * EVERY SEND IS FIRE-AND-FORGET AND SWALLOWS ITS ERRORS. The transition is
 * already committed when the email goes out; a missing account row or a
 * transport outage must never turn an accepted reservation into a failed
 * request. Each function resolves to `void` and never throws.
 *
 * WHO GETS WHAT:
 * - the guest: requested, accepted, rejected, expired, cancelled by the venue;
 * - the venue owner (the owner ACCOUNT's own email): a new request, a
 *   cancellation by the guest.
 * The emails carry the guest's NAME but never their phone or email address.
 *
 * @module lib/venue-reservation-notifications
 */

import { getDb, users } from '@repo/db';
import {
    buildVenueReservationNoticeSubject,
    NotificationType,
    type VenueReservationNoticeKind,
    type VenueReservationNoticePayload
} from '@repo/notifications';
import type { VenueReservationWithVenue } from '@repo/service-core';
import { eq } from 'drizzle-orm';
import { resolveRecipientLocale } from '../services/notification-recipient-locale';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { trySendNotification } from '../utils/notification-helper';

/** Which side of the reservation an email is addressed to. */
type Audience = 'guest' | 'owner';

/** The notification type of each notice kind. */
const TYPE_BY_KIND: Readonly<
    Record<VenueReservationNoticeKind, VenueReservationNoticePayload['type']>
> = {
    requested: NotificationType.VENUE_RESERVATION_REQUESTED,
    new: NotificationType.VENUE_RESERVATION_NEW,
    accepted: NotificationType.VENUE_RESERVATION_ACCEPTED,
    rejected: NotificationType.VENUE_RESERVATION_REJECTED,
    expired: NotificationType.VENUE_RESERVATION_EXPIRED,
    cancelledByVenue: NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE,
    cancelledByGuest: NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST
};

/**
 * Absolute link a notice sends the recipient to: the guest's reservations, or
 * the venue's reservations panel.
 *
 * @param params.audience - Who reads the email.
 * @param params.locale - The recipient's web language.
 * @param params.venueId - The venue (panel link).
 */
export function buildReservationActionUrl({
    audience,
    locale,
    venueId
}: {
    readonly audience: Audience;
    readonly locale: string;
    readonly venueId: string;
}): string {
    const site = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
    return audience === 'guest'
        ? `${site}/${locale}/mi-cuenta/reservas/`
        : `${site}/${locale}/mi-cuenta/comercio/venue/${encodeURIComponent(venueId)}/reservas/`;
}

/** Resolves an account's address, or nothing when it cannot be reached. */
async function loadRecipient(userId: string) {
    const [row] = await getDb()
        .select({ id: users.id, email: users.email, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
    return row?.email ? row : null;
}

/** Sends one notice. Never throws. */
async function sendNotice({
    kind,
    audience,
    data
}: {
    readonly kind: VenueReservationNoticeKind;
    readonly audience: Audience;
    readonly data: VenueReservationWithVenue;
}): Promise<void> {
    try {
        const { reservation, venue } = data;
        const recipient = await loadRecipient(
            audience === 'guest' ? reservation.userId : venue.ownerId
        );
        if (!recipient) return;
        const locale = await resolveRecipientLocale({ userId: recipient.id });
        await trySendNotification({
            type: TYPE_BY_KIND[kind],
            recipientEmail: recipient.email,
            recipientName: recipient.displayName ?? '',
            userId: recipient.id,
            locale,
            noticeSubject: buildVenueReservationNoticeSubject({
                locale,
                kind,
                venueName: venue.name
            }).subject,
            venueName: venue.name,
            reservationDate: reservation.reservationDate,
            reservationTime: reservation.reservationTime.slice(0, 5),
            partySize: reservation.partySize,
            reservationKind: reservation.kind,
            guestName: audience === 'owner' ? (reservation.contactName ?? undefined) : undefined,
            shortCode: kind === 'accepted' ? reservation.shortCode : undefined,
            decisionNote: reservation.decisionNote ?? undefined,
            actionUrl: buildReservationActionUrl({ audience, locale, venueId: venue.id })
        });
    } catch (error) {
        apiLogger.warn(
            { error, kind, reservationId: data.reservation.id },
            '[venue-reservation-notifications] send failed, ignoring'
        );
    }
}

/**
 * Tells both parties a request was made: the guest gets "the venue has 24 hours
 * to answer", the owner gets the new request (R-4: the venue may never open the
 * panel, so each request is mailed).
 *
 * @param data - The new reservation with its venue.
 */
export async function notifyReservationRequested(data: VenueReservationWithVenue): Promise<void> {
    await sendNotice({ kind: 'requested', audience: 'guest', data });
    await sendNotice({ kind: 'new', audience: 'owner', data });
}

/**
 * Tells the guest the venue accepted (with the short code).
 *
 * @param data - The confirmed reservation with its venue.
 */
export async function notifyReservationAccepted(data: VenueReservationWithVenue): Promise<void> {
    await sendNotice({ kind: 'accepted', audience: 'guest', data });
}

/**
 * Tells the guest the venue rejected, with the venue's reason when it gave one.
 *
 * @param data - The rejected reservation with its venue.
 */
export async function notifyReservationRejected(data: VenueReservationWithVenue): Promise<void> {
    await sendNotice({ kind: 'rejected', audience: 'guest', data });
}

/**
 * Tells the guest the request expired unanswered. Called by the expiry cron
 * once per row it moved.
 *
 * @param data - The expired reservation with its venue.
 */
export async function notifyReservationExpired(data: VenueReservationWithVenue): Promise<void> {
    await sendNotice({ kind: 'expired', audience: 'guest', data });
}

/**
 * Tells the guest the venue cancelled (the other party always gets an email).
 *
 * @param data - The cancelled reservation with its venue.
 */
export async function notifyReservationCancelledByVenue(
    data: VenueReservationWithVenue
): Promise<void> {
    await sendNotice({ kind: 'cancelledByVenue', audience: 'guest', data });
}

/**
 * Tells the venue owner the guest cancelled (the other party always gets an email).
 *
 * @param data - The cancelled reservation with its venue.
 */
export async function notifyReservationCancelledByGuest(
    data: VenueReservationWithVenue
): Promise<void> {
    await sendNotice({ kind: 'cancelledByGuest', audience: 'owner', data });
}
