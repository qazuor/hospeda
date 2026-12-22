/**
 * Catalog entries of the seven venue reservation notices (HOS-2275), split out
 * of `notification-community.ts` to keep that file under the size limit. They
 * are spread into `NOTIFICATION_COMMUNITY_ENTRIES`.
 *
 * Every entry has a Spanish scenario; `venue_reservation_requested` also has
 * English and Portuguese ones, so the previewer shows the three languages.
 *
 * @module catalog/entries/notification-venue-reservation
 */

import {
    buildVenueReservationNoticeSubject,
    type VenueReservationNoticeKind
} from '../../templates/venue-reservation/venue-reservation-notice.js';
import {
    NotificationType,
    type VenueReservationNoticePayload
} from '../../types/notification.types.js';
import { defineNotificationEntry } from '../define-entry.js';
import { SAMPLE_RECIPIENT, SAMPLE_SITE_URL } from '../sample-data.js';
import type { EmailCatalogEntry } from '../types.js';

const SAMPLE_VENUE = 'Parrilla Don José (ejemplo)';
/** Own-site links follow the scenario's locale, like the mail's layout does (HOS-3196). */
const guestUrl = (locale: string): string => `${SAMPLE_SITE_URL}/${locale}/mi-cuenta/reservas/`;
const panelUrl = (locale: string): string =>
    `${SAMPLE_SITE_URL}/${locale}/mi-cuenta/comercio/venue/ejemplo/reservas/`;

type NoticeType = VenueReservationNoticePayload['type'];

/** Builds the sample input of one notice in one locale. */
function sample(args: {
    readonly type: NoticeType;
    readonly kind: VenueReservationNoticeKind;
    readonly locale: 'es' | 'en' | 'pt';
    readonly toOwner?: boolean;
    readonly extra?: Partial<VenueReservationNoticePayload>;
}): VenueReservationNoticePayload {
    return {
        ...SAMPLE_RECIPIENT,
        type: args.type,
        locale: args.locale,
        noticeSubject: buildVenueReservationNoticeSubject({
            locale: args.locale,
            kind: args.kind,
            venueName: SAMPLE_VENUE
        }).subject,
        venueName: SAMPLE_VENUE,
        reservationDate: '2026-12-26',
        reservationTime: '21:30',
        partySize: 4,
        reservationKind: 'TABLE',
        actionUrl: args.toOwner ? panelUrl(args.locale) : guestUrl(args.locale),
        ...(args.extra ?? {})
    };
}

/** One localised scenario of the guest's "requested" notice. */
function requestedScenario(args: { readonly locale: 'es' | 'en' | 'pt'; readonly label: string }) {
    return {
        id: args.locale,
        label: args.label,
        locale: args.locale,
        input: sample({
            type: NotificationType.VENUE_RESERVATION_REQUESTED,
            kind: 'requested',
            locale: args.locale
        })
    };
}

/** The seven reservation notices. */
export const NOTIFICATION_VENUE_RESERVATION_ENTRIES: readonly EmailCatalogEntry[] = [
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_REQUESTED,
        name: 'Reserva solicitada (al turista)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            requestedScenario({ locale: 'es', label: 'Español' }),
            requestedScenario({ locale: 'en', label: 'Inglés' }),
            requestedScenario({ locale: 'pt', label: 'Portugués' })
        ]
    }),
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_NEW,
        name: 'Reserva nueva (al dueño del local)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: sample({
                    type: NotificationType.VENUE_RESERVATION_NEW,
                    kind: 'new',
                    locale: 'es',
                    toOwner: true,
                    extra: { guestName: 'Lucía Fernández (ejemplo)' }
                })
            }
        ]
    }),
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_ACCEPTED,
        name: 'Reserva aceptada (al turista)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: sample({
                    type: NotificationType.VENUE_RESERVATION_ACCEPTED,
                    kind: 'accepted',
                    locale: 'es',
                    extra: { shortCode: 'K7M2QX9T' }
                })
            }
        ]
    }),
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_REJECTED,
        name: 'Reserva rechazada (al turista)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-with-reason',
                label: 'Español, con motivo',
                input: sample({
                    type: NotificationType.VENUE_RESERVATION_REJECTED,
                    kind: 'rejected',
                    locale: 'es',
                    extra: { decisionNote: 'Esa noche hay un evento privado.' }
                })
            }
        ]
    }),
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_EXPIRED,
        name: 'Reserva vencida sin respuesta (al turista)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: sample({
                    type: NotificationType.VENUE_RESERVATION_EXPIRED,
                    kind: 'expired',
                    locale: 'es'
                })
            }
        ]
    }),
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE,
        name: 'Reserva cancelada por el local (al turista)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: sample({
                    type: NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE,
                    kind: 'cancelledByVenue',
                    locale: 'es',
                    extra: { decisionNote: 'Cerramos por mantenimiento.' }
                })
            }
        ]
    }),
    defineNotificationEntry<VenueReservationNoticePayload>({
        type: NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST,
        name: 'Reserva cancelada por el turista (al dueño del local)',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Español',
                input: sample({
                    type: NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST,
                    kind: 'cancelledByGuest',
                    locale: 'es',
                    toOwner: true,
                    extra: { guestName: 'Lucía Fernández (ejemplo)' }
                })
            }
        ]
    })
];
