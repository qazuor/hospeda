/**
 * The emails of the departure reservation flow (HOS-1040), in the language of
 * each recipient. Every send swallows its errors: the state change is already
 * committed. No email carries a phone number or an email address.
 *
 * @module lib/experience-reservation-notifications
 */

import { ExperienceGuideModel, type ExperienceReservationRecord, getDb, users } from '@repo/db';
import {
    buildExperienceReservationNoticeSubject,
    type ExperienceReservationNoticeKind,
    type ExperienceReservationNoticePayload,
    NotificationType
} from '@repo/notifications';
import { eq } from 'drizzle-orm';
import { resolveRecipientLocale } from '../services/notification-recipient-locale';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { trySendNotification } from '../utils/notification-helper';

const TYPE_BY_KIND: Readonly<
    Record<ExperienceReservationNoticeKind, ExperienceReservationNoticePayload['type']>
> = {
    requested: NotificationType.EXPERIENCE_RESERVATION_REQUESTED,
    new: NotificationType.EXPERIENCE_RESERVATION_NEW,
    confirmed: NotificationType.EXPERIENCE_RESERVATION_CONFIRMED,
    rejected: NotificationType.EXPERIENCE_RESERVATION_REJECTED,
    expired: NotificationType.EXPERIENCE_RESERVATION_EXPIRED,
    cancelledByOwner: NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_OWNER,
    cancelledByGuest: NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_GUEST,
    rescheduled: NotificationType.EXPERIENCE_RESERVATION_RESCHEDULED,
    cancelledByStaff: NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF,
    cancelledByStaffOwner: NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF_OWNER
};

/** `cancelledByStaffOwner` has its own sender: one per departure, not per reservation. */
const OWNER_KINDS: readonly ExperienceReservationNoticeKind[] = ['new', 'cancelledByGuest'];

const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const day = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE });
const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit'
});

/** The guide of the outing, when it has one. */
async function guideName(record: ExperienceReservationRecord): Promise<string | undefined> {
    const { guideId, experience } = record;
    if (!guideId || !experience.ownerId) return undefined;
    const [guide] = await new ExperienceGuideModel().listByIds({
        ids: [guideId],
        ownerId: experience.ownerId
    });
    return guide?.name;
}

/** The owner's page of one experience's reservations. */
const ownerUrl = ({ locale, experienceId }: { locale: string; experienceId: string }) =>
    `${env.HOSPEDA_SITE_URL.replace(/\/$/, '')}/${locale}/mi-cuenta/comercio/experience/${encodeURIComponent(experienceId)}/reservas/`;

/** The account a notice goes to, when it still has a mailbox. */
async function recipientOf(userId: string) {
    const [recipient] = await getDb()
        .select({ id: users.id, email: users.email, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
    return recipient?.email ? recipient : undefined;
}

/**
 * Tells the owner, once per departure, that staff cancelled it. Sent even with
 * no reservations on it, so it is not tied to one. Never throws.
 */
export async function notifyOwnerStaffCancellation({
    experience,
    startsAt,
    partySize,
    reason
}: {
    readonly experience: {
        readonly id: string;
        readonly name: string;
        readonly ownerId: string | null;
    };
    readonly startsAt: Date;
    /** Seats of the cancelled reservations; 0 leaves the count out of the mail. */
    readonly partySize: number;
    readonly reason: string;
}): Promise<void> {
    try {
        if (!experience.ownerId) return;
        const recipient = await recipientOf(experience.ownerId);
        if (!recipient) return;
        const locale = await resolveRecipientLocale({ userId: recipient.id });
        const kind = 'cancelledByStaffOwner';
        await trySendNotification({
            type: TYPE_BY_KIND[kind],
            recipientEmail: recipient.email,
            recipientName: recipient.displayName ?? '',
            userId: recipient.id,
            locale,
            noticeSubject: buildExperienceReservationNoticeSubject({
                locale,
                kind,
                experienceName: experience.name
            }).subject,
            experienceName: experience.name,
            departureDate: day.format(startsAt),
            departureTime: hour.format(startsAt),
            partySize,
            decisionNote: reason,
            actionUrl: ownerUrl({ locale, experienceId: experience.id })
        });
    } catch (error) {
        apiLogger.warn(
            { error, experienceId: experience.id },
            '[experience-reservation-notifications] send failed, ignoring'
        );
    }
}

/** Sends one notice about one reservation. Never throws. */
export async function notifyExperienceReservation({
    kind,
    record
}: {
    readonly kind: Exclude<ExperienceReservationNoticeKind, 'cancelledByStaffOwner'>;
    readonly record: ExperienceReservationRecord;
}): Promise<void> {
    try {
        const { reservation, experience, startsAt } = record;
        const toOwner = OWNER_KINDS.includes(kind);
        const recipientId = toOwner ? experience.ownerId : reservation.userId;
        if (!recipientId) return;
        const recipient = await recipientOf(recipientId);
        if (!recipient) return;
        const locale = await resolveRecipientLocale({ userId: recipient.id });
        const site = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
        await trySendNotification({
            type: TYPE_BY_KIND[kind],
            recipientEmail: recipient.email,
            recipientName: recipient.displayName ?? '',
            userId: recipient.id,
            locale,
            noticeSubject: buildExperienceReservationNoticeSubject({
                locale,
                kind,
                experienceName: experience.name
            }).subject,
            experienceName: experience.name,
            departureDate: day.format(startsAt),
            departureTime: hour.format(startsAt),
            partySize: reservation.partySize,
            guestName: toOwner ? (reservation.contactName ?? undefined) : undefined,
            shortCode: kind === 'confirmed' ? reservation.shortCode : undefined,
            guideName: kind === 'confirmed' ? await guideName(record) : undefined,
            expiresAt:
                kind === 'requested' || kind === 'new'
                    ? `${day.format(reservation.expiresAt)} ${hour.format(reservation.expiresAt)}`
                    : undefined,
            decisionNote: toOwner ? undefined : (reservation.decisionNote ?? undefined),
            actionUrl: toOwner
                ? ownerUrl({ locale, experienceId: experience.id })
                : `${site}/${locale}/mi-cuenta/reservas/`
        });
    } catch (error) {
        apiLogger.warn(
            { error, kind, reservationId: record.reservation.id },
            '[experience-reservation-notifications] send failed, ignoring'
        );
    }
}
