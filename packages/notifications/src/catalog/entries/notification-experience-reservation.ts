/**
 * Catalog entries of the departure reservation notices (HOS-1040), one Spanish
 * scenario each plus English and Portuguese for the request.
 */
import {
    buildExperienceReservationNoticeSubject,
    type ExperienceReservationNoticeKind
} from '../../templates/experience-reservation/experience-reservation-copy.js';
import {
    type ExperienceReservationNoticePayload,
    NotificationType
} from '../../types/notification.types.js';
import { defineNotificationEntry } from '../define-entry.js';
import { SAMPLE_RECIPIENT, SAMPLE_SITE_URL } from '../sample-data.js';
import type { EmailCatalogEntry } from '../types.js';

const SAMPLE_EXPERIENCE = 'Paseo en lancha (ejemplo)';

const NOTICES = [
    ['REQUESTED', 'requested', 'Reserva de salida solicitada (al viajero)'],
    ['NEW', 'new', 'Pedido de salida nuevo (al dueño)'],
    ['CONFIRMED', 'confirmed', 'Reserva de salida confirmada'],
    ['REJECTED', 'rejected', 'Pedido de salida rechazado'],
    ['EXPIRED', 'expired', 'Pedido de salida vencido'],
    ['CANCELLED_BY_OWNER', 'cancelledByOwner', 'Reserva de salida cancelada por el dueño'],
    [
        'CANCELLED_BY_GUEST',
        'cancelledByGuest',
        'Reserva de salida cancelada por el viajero (al dueño)'
    ],
    ['RESCHEDULED', 'rescheduled', 'Cambio de fecha u hora de una salida'],
    ['CANCELLED_BY_STAFF', 'cancelledByStaff', 'Salida cancelada por el equipo (al viajero)'],
    [
        'CANCELLED_BY_STAFF_OWNER',
        'cancelledByStaffOwner',
        'Salida cancelada por el equipo (al dueño)'
    ]
] as const;

function scenario({
    type,
    kind,
    locale,
    label
}: {
    readonly type: ExperienceReservationNoticePayload['type'];
    readonly kind: ExperienceReservationNoticeKind;
    readonly locale: 'es' | 'en' | 'pt';
    readonly label: string;
}) {
    const input: ExperienceReservationNoticePayload = {
        ...SAMPLE_RECIPIENT,
        type,
        locale,
        noticeSubject: buildExperienceReservationNoticeSubject({
            locale,
            kind,
            experienceName: SAMPLE_EXPERIENCE
        }).subject,
        experienceName: SAMPLE_EXPERIENCE,
        departureDate: '2027-01-10',
        departureTime: '09:00',
        partySize: 3,
        guestName: 'Ana',
        actionUrl: `${SAMPLE_SITE_URL}/${locale}/mi-cuenta/reservas/`
    };
    return { id: locale, label, locale, input };
}

/** The ten departure reservation notices. */
export const NOTIFICATION_EXPERIENCE_RESERVATION_ENTRIES: readonly EmailCatalogEntry[] =
    NOTICES.map(([key, kind, name]) => {
        const type = NotificationType[
            `EXPERIENCE_RESERVATION_${key}`
        ] as ExperienceReservationNoticePayload['type'];
        const spanish = scenario({ type, kind, locale: 'es', label: 'Español' });
        const others =
            kind === 'requested'
                ? [
                      scenario({ type, kind, locale: 'en', label: 'Inglés' }),
                      scenario({ type, kind, locale: 'pt', label: 'Portugués' })
                  ]
                : [];
        return defineNotificationEntry<ExperienceReservationNoticePayload>({
            type,
            name,
            domain: 'listing',
            audience: 'user',
            scenarios: [spanish, ...others]
        });
    });
