/**
 * VenueReservationNotice email template and its seven notification types
 * (HOS-2275).
 *
 * Pins what each notice carries: es/en/pt copy that differs per locale, the
 * short code only on the acceptance, the venue's note only on a rejection or a
 * cancellation by the venue, the guest's name only where it is addressed to the
 * venue, the TRANSACTIONAL category of all seven, and that the production
 * selector (the one `NotificationService` uses) renders every type.
 *
 * @module test/templates/venue-reservation-notice.templates.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_CATEGORY_MAP } from '../../src/config/notification-categories';
import { COMMUNITY_NOTIFICATION_TEMPLATES } from '../../src/services/notification-templates/community';
import {
    buildVenueReservationNoticeSubject,
    VenueReservationNotice,
    type VenueReservationNoticeKind,
    type VenueReservationNoticeLocale,
    type VenueReservationNoticeProps
} from '../../src/templates/venue-reservation/venue-reservation-notice';
import {
    NotificationType,
    type VenueReservationNoticePayload
} from '../../src/types/notification.types';

const LOCALES: readonly VenueReservationNoticeLocale[] = ['es', 'en', 'pt'];
const KINDS: readonly VenueReservationNoticeKind[] = [
    'requested',
    'new',
    'accepted',
    'rejected',
    'expired',
    'cancelledByVenue',
    'cancelledByGuest'
];

const TYPE_BY_KIND: Record<VenueReservationNoticeKind, VenueReservationNoticePayload['type']> = {
    requested: NotificationType.VENUE_RESERVATION_REQUESTED,
    new: NotificationType.VENUE_RESERVATION_NEW,
    accepted: NotificationType.VENUE_RESERVATION_ACCEPTED,
    rejected: NotificationType.VENUE_RESERVATION_REJECTED,
    expired: NotificationType.VENUE_RESERVATION_EXPIRED,
    cancelledByVenue: NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE,
    cancelledByGuest: NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST
};

const base: VenueReservationNoticeProps = {
    kind: 'accepted',
    locale: 'es',
    recipientName: 'Lucía',
    venueName: 'Parrilla Don José',
    reservationDate: '2026-12-26',
    reservationTime: '21:30',
    partySize: 4,
    reservationKind: 'TABLE',
    guestName: 'Lucía Fernández',
    shortCode: 'K7M2QX9T',
    decisionNote: 'Evento privado esa noche',
    actionUrl: 'https://hospeda.test/es/mi-cuenta/reservas/'
};

const html = (over: Partial<VenueReservationNoticeProps> = {}) =>
    renderToStaticMarkup(VenueReservationNotice({ ...base, ...over }));

describe('VenueReservationNotice', () => {
    it.each(KINDS)('renders the %s notice with the venue, the reservation and the link', (kind) => {
        const out = html({ kind });
        expect(out).toContain('Parrilla Don José');
        expect(out).toContain('2026-12-26');
        expect(out).toContain('21:30');
        expect(out).toContain(base.actionUrl);
    });

    it.each(KINDS)('writes the %s notice differently in es, en and pt', (kind) => {
        const rendered = LOCALES.map((locale) => html({ kind, locale }));
        expect(new Set(rendered).size).toBe(3);
    });

    it('shows the short code on the acceptance only', () => {
        expect(html({ kind: 'accepted' })).toContain('K7M2QX9T');
        for (const kind of KINDS.filter((k) => k !== 'accepted')) {
            expect(html({ kind })).not.toContain('K7M2QX9T');
        }
    });

    it("shows the venue's note on a rejection and on a cancellation by the venue only", () => {
        expect(html({ kind: 'rejected' })).toContain('Evento privado esa noche');
        expect(html({ kind: 'cancelledByVenue' })).toContain('Evento privado esa noche');
        for (const kind of ['accepted', 'expired', 'requested', 'new'] as const) {
            expect(html({ kind })).not.toContain('Evento privado esa noche');
        }
    });

    it('names the guest on the notices addressed to the venue', () => {
        expect(html({ kind: 'new' })).toContain('Lucía Fernández');
        expect(html({ kind: 'cancelledByGuest' })).toContain('Lucía Fernández');
    });

    it('tells the guest the venue has 24 hours, and that expiry has no consequence', () => {
        expect(html({ kind: 'requested' })).toContain('24 horas');
        expect(html({ kind: 'expired' })).toContain('ni consecuencia');
    });

    it('builds a different subject per locale and kind', () => {
        const subjects = LOCALES.flatMap((locale) =>
            KINDS.map(
                (kind) =>
                    buildVenueReservationNoticeSubject({
                        locale,
                        kind,
                        venueName: 'Parrilla Don José'
                    }).subject
            )
        );
        expect(new Set(subjects).size).toBe(21);
        expect(subjects.every((s) => s.includes('Parrilla Don José'))).toBe(true);
    });
});

describe('the seven reservation notification types', () => {
    it.each(KINDS)('%s is TRANSACTIONAL', (kind) => {
        expect(NOTIFICATION_CATEGORY_MAP[TYPE_BY_KIND[kind]]).toBe('transactional');
    });

    it.each(KINDS)('the production selector renders %s from its payload', (kind) => {
        // Arrange
        const type = TYPE_BY_KIND[kind];
        const payload: VenueReservationNoticePayload = {
            type,
            recipientEmail: 'x@example.com',
            recipientName: 'Lucía',
            userId: 'user_1',
            locale: 'en',
            noticeSubject: 'subject',
            venueName: 'Parrilla Don José',
            reservationDate: '2026-12-26',
            reservationTime: '21:30',
            partySize: 1,
            reservationKind: 'VIP',
            actionUrl: 'https://hospeda.test/x'
        };
        const selector = COMMUNITY_NOTIFICATION_TEMPLATES[type];

        // Act
        const element = selector?.({ payload, siteUrl: 'https://hospeda.test' });

        // Assert
        expect(selector).toBeDefined();
        const out = renderToStaticMarkup(element as never);
        expect(out).toContain('Parrilla Don José');
        expect(out).toContain('1 person');
        expect(out).toContain('VIP');
    });
});
