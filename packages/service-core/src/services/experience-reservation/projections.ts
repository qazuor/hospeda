import type { ExperienceReservationRecord } from '@repo/db';
import type {
    AdminExperienceReservation,
    ExperienceReservationGuest,
    ExperienceReservationOwner
} from '@repo/schemas';
import { formatArgentinePhone } from '@repo/utils/phone';
import { canApplyExperienceReservationAction, isWithinGuestCancel } from './rules';

const core = ({ reservation, startsAt }: ExperienceReservationRecord) => ({
    id: reservation.id,
    departureId: reservation.departureId,
    shortCode: reservation.shortCode,
    status: reservation.status,
    partySize: reservation.partySize,
    startsAt: startsAt.toISOString(),
    requestedAt: reservation.requestedAt.toISOString(),
    expiresAt: reservation.expiresAt.toISOString(),
    decisionNote: reservation.decisionNote
});

/** What the traveller reads about their own reservation. */
export function toGuestView({
    record,
    now
}: {
    readonly record: ExperienceReservationRecord;
    readonly now: Date;
}): ExperienceReservationGuest {
    const { id, name, slug } = record.experience;
    return {
        ...core(record),
        experience: { id, name, slug },
        canCancel:
            canApplyExperienceReservationAction({
                action: 'CANCEL_BY_GUEST',
                status: record.reservation.status
            }) && isWithinGuestCancel({ now, startsAt: record.startsAt })
    };
}

/** What the owner reads: contact data, never the account email. */
export function toOwnerView(record: ExperienceReservationRecord): ExperienceReservationOwner {
    const { contactName, contactPhone, note } = record.reservation;
    return {
        ...core(record),
        contactName,
        contactPhone,
        contactPhoneDisplay: contactPhone ? formatArgentinePhone({ phone: contactPhone }) : null,
        note
    };
}

/** What staff reads: the owner view without phone or note. */
export function toAdminView(record: ExperienceReservationRecord): AdminExperienceReservation {
    return { ...core(record), contactName: record.reservation.contactName };
}
