/**
 * The email of a broken calendar names the unit it belongs to, and a common listing keeps the
 * email it always had (HOS-4102, AC-7.11).
 */
import { renderEmailBodies } from '@repo/email';
import { describe, expect, it } from 'vitest';
import { renderNotificationEmail } from '../../src/services/notification-render';
import {
    type AccommodationCalendarFeedBrokenPayload,
    NotificationType
} from '../../src/types/notification.types';
import { CommonListingCalendarEmail } from '../fixtures/common-listing-calendar-email';

const siteUrl = 'https://hospeda.com.ar';
const editor = `${siteUrl}/es/mi-cuenta/propiedades/listing-1/editar`;

const common: AccommodationCalendarFeedBrokenPayload = {
    type: NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN,
    recipientEmail: 'host@example.test',
    recipientName: 'Ana',
    userId: 'user-1',
    accommodationName: 'El Palmar',
    providerLabel: 'Airbnb',
    reconnectUrl: `${editor}#calendar-sync`
};
const ofUnit = (unitName: string): AccommodationCalendarFeedBrokenPayload => ({
    ...common,
    unitName,
    reconnectUrl: `${editor}/calendario?unitId=unit-1#calendar-sync`
});

async function emailOf(payload: AccommodationCalendarFeedBrokenPayload) {
    const { subject, react, unresolvedPlaceholders } = renderNotificationEmail({
        payload,
        siteUrl
    });
    expect(unresolvedPlaceholders).toEqual([]);
    const { html, text } = await renderEmailBodies({
        react,
        attribution: { medium: 'transactional', templateKey: 'accommodation_calendar_feed_broken' }
    });
    return { subject, html, text: text.replace(/\s+/g, ' ') };
}

describe('the email of the broken calendar of a unit', () => {
    it('names the listing and the unit, and links to the calendar section', async () => {
        const { subject, html, text } = await emailOf(ofUnit('Cabaña Ceibo'));

        expect(subject).toBe(
            'Tu calendario de Airbnb dejó de sincronizarse — Cabaña Ceibo, El Palmar'
        );
        expect(text).toContain(
            'externo de Airbnb conectado a tu alojamiento El Palmar, unidad Cabaña Ceibo.'
        );
        expect(html).toContain('Unidad');
        expect(html).toContain('/propiedades/listing-1/editar/calendario?unitId=unit-1');
        expect(html).toContain('#calendar-sync');
    });

    it('two units of one listing give two different subjects', async () => {
        const [coral, ceibo] = await Promise.all([
            emailOf(ofUnit('Coral')),
            emailOf(ofUnit('Ceibo'))
        ]);

        expect(coral.subject).not.toBe(ceibo.subject);
    });

    it('escapes the name of the unit', async () => {
        const { html } = await emailOf(ofUnit('<img src=x onerror=alert(1)>'));

        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });
});

describe('the email of a common listing', () => {
    it('has the subject, the text and the link of always, and no unit', async () => {
        const { subject, html, text } = await emailOf(common);

        expect(subject).toBe('Tu calendario de Airbnb dejó de sincronizarse — El Palmar');
        expect(text).toContain('externo de Airbnb conectado a tu alojamiento El Palmar.');
        expect(html).toContain('/propiedades/listing-1/editar');
        expect(html).not.toContain('unitId');
        expect(html).not.toMatch(/unidad/i);
    });

    it('is, byte by byte, the email from before the units', async () => {
        const attribution = {
            medium: 'transactional',
            templateKey: 'accommodation_calendar_feed_broken'
        } as const;
        const { recipientName, accommodationName, providerLabel, reconnectUrl } = common;
        const before = await renderEmailBodies({
            react: CommonListingCalendarEmail({
                recipientName,
                accommodationName,
                providerLabel,
                reconnectUrl
            }),
            attribution
        });
        const { react } = renderNotificationEmail({ payload: common, siteUrl });

        expect(await renderEmailBodies({ react, attribution })).toEqual(before);
    });
});
