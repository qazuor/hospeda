/**
 * VenueGroupNotice email template and its three notification types (HOS-2277).
 *
 * Pins: es/en/pt copy that differs per locale, the `cancelledBy` wording, the
 * joiner's name only on the organizer notice, HTML escaping of every
 * user-supplied string (AC-13), no pass/QR wording, the TRANSACTIONAL category
 * and that the production selector renders each type.
 *
 * @module test/templates/venue-group-notice.templates.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_CATEGORY_MAP } from '../../src/config/notification-categories';
import { COMMUNITY_NOTIFICATION_TEMPLATES } from '../../src/services/notification-templates/community';
import {
    buildVenueGroupNoticeSubject,
    VenueGroupNotice,
    type VenueGroupNoticeKind,
    type VenueGroupNoticeLocale,
    type VenueGroupNoticeProps
} from '../../src/templates/venue-reservation/venue-group-notice';
import { NotificationType, type VenueGroupNoticePayload } from '../../src/types/notification.types';
import { getSubject } from '../../src/utils/subject-builder';

const LOCALES: readonly VenueGroupNoticeLocale[] = ['es', 'en', 'pt'];
const KINDS: readonly VenueGroupNoticeKind[] = ['joined', 'memberConfirmed', 'cancelled'];

const TYPE_BY_KIND: Record<VenueGroupNoticeKind, VenueGroupNoticePayload['type']> = {
    joined: NotificationType.VENUE_GROUP_JOINED,
    memberConfirmed: NotificationType.VENUE_GROUP_MEMBER_CONFIRMED,
    cancelled: NotificationType.VENUE_GROUP_CANCELLED
};

const base: VenueGroupNoticeProps = {
    kind: 'joined',
    locale: 'es',
    recipientName: 'Lucía',
    groupName: 'Despedida de Sofi',
    venueName: 'Parrilla Don José',
    serviceDate: '2026-12-26',
    arrivalTime: '21:30',
    memberName: 'Martina Gómez',
    cancelledBy: 'VENUE',
    actionUrl: 'https://hospeda.test/es/mi-cuenta/reservas/'
};

const html = (over: Partial<VenueGroupNoticeProps> = {}) =>
    renderToStaticMarkup(VenueGroupNotice({ ...base, ...over }));

describe('VenueGroupNotice', () => {
    it.each(KINDS)('renders the %s notice with group, venue, date, time and link', (kind) => {
        const out = html({ kind });
        expect(out).toContain('Despedida de Sofi');
        expect(out).toContain('Parrilla Don José');
        expect(out).toContain('2026-12-26');
        expect(out).toContain('21:30');
        expect(out).toContain(base.actionUrl);
    });

    it.each(KINDS)('writes the %s notice differently in es, en and pt', (kind) => {
        const rendered = LOCALES.map((locale) => html({ kind, locale }));
        expect(new Set(rendered).size).toBe(3);
    });

    it.each(LOCALES)('names the joiner on the organizer notice only (%s)', (locale) => {
        expect(html({ kind: 'joined', locale })).toContain('Martina Gómez');
        expect(html({ kind: 'memberConfirmed', locale })).not.toContain('Martina Gómez');
        expect(html({ kind: 'cancelled', locale })).not.toContain('Martina Gómez');
    });

    it.each(LOCALES)('words the cancellation by who cancelled (%s)', (locale) => {
        const byVenue = html({ kind: 'cancelled', locale, cancelledBy: 'VENUE' });
        const byOrganizer = html({ kind: 'cancelled', locale, cancelledBy: 'ORGANIZER' });
        expect(byVenue).not.toBe(byOrganizer);
    });

    it('says the venue cancelled, or the organizer, in Spanish', () => {
        expect(html({ kind: 'cancelled', cancelledBy: 'VENUE' })).toContain(
            'Parrilla Don José canceló la reserva'
        );
        expect(html({ kind: 'cancelled', cancelledBy: 'ORGANIZER' })).toContain(
            'El organizador canceló la reserva'
        );
    });

    it.each(
        LOCALES.flatMap((l) => KINDS.map((k) => [l, k] as const))
    )('has no pass, QR or code wording (%s, %s)', (locale, kind) => {
        const text = html({ kind, locale }).toLowerCase();
        expect(text).not.toMatch(/\bqr\b|\bpass\b|\bpase\b|código|codigo|\bcode\b/);
    });

    it('escapes every user-supplied string (AC-13)', () => {
        // Arrange
        const evil = '<script>alert(1)</script>';

        // Act
        const outputs = KINDS.flatMap((kind) =>
            LOCALES.map((locale) =>
                html({
                    kind,
                    locale,
                    groupName: evil,
                    memberName: evil,
                    venueName: evil,
                    recipientName: evil
                })
            )
        );

        // Assert
        for (const out of outputs) {
            expect(out).not.toContain('<script>');
            expect(out).toContain('&lt;script&gt;');
        }
    });

    it('builds a different subject per locale and kind, with cancelledBy variants', () => {
        const subjects = LOCALES.flatMap((locale) => [
            ...KINDS.filter((k) => k !== 'cancelled').map(
                (kind) =>
                    buildVenueGroupNoticeSubject({
                        locale,
                        kind,
                        groupName: 'Despedida de Sofi',
                        venueName: 'Parrilla Don José',
                        memberName: 'Martina'
                    }).subject
            ),
            ...(['VENUE', 'ORGANIZER'] as const).map(
                (cancelledBy) =>
                    buildVenueGroupNoticeSubject({
                        locale,
                        kind: 'cancelled',
                        groupName: 'Despedida de Sofi',
                        venueName: 'Parrilla Don José',
                        cancelledBy
                    }).subject
            )
        ]);
        expect(new Set(subjects).size).toBe(12);
        expect(subjects.every((s) => s.includes('Despedida de Sofi'))).toBe(true);
    });
});

describe('the three group notification types', () => {
    it.each(KINDS)('%s is TRANSACTIONAL', (kind) => {
        expect(NOTIFICATION_CATEGORY_MAP[TYPE_BY_KIND[kind]]).toBe('transactional');
    });

    it.each(KINDS)('the subject pattern of %s is the placeholder the payload fills', (kind) => {
        expect(getSubject(TYPE_BY_KIND[kind], { noticeSubject: 'Hola' })).toBe('Hola');
    });

    it.each(KINDS)('the production selector renders %s from its payload', (kind) => {
        // Arrange
        const type = TYPE_BY_KIND[kind];
        const payload: VenueGroupNoticePayload = {
            type,
            recipientEmail: 'x@example.com',
            recipientName: 'Lucía',
            userId: 'user_1',
            locale: 'en',
            noticeSubject: 'subject',
            groupName: 'Sofi night',
            venueName: 'Parrilla Don José',
            serviceDate: '2026-12-26',
            arrivalTime: '21:30',
            memberName: 'Martina',
            cancelledBy: 'ORGANIZER',
            actionUrl: 'https://hospeda.test/x'
        };
        const selector = COMMUNITY_NOTIFICATION_TEMPLATES[type];

        // Act
        const element = selector?.({ payload, siteUrl: 'https://hospeda.test' });

        // Assert
        expect(selector).toBeDefined();
        const out = renderToStaticMarkup(element as never);
        expect(out).toContain('Sofi night');
        expect(out).toContain('Parrilla Don José');
    });
});
