import type { EmailOutboxRow } from '@repo/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
    createVenueGuestListRenderers,
    VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE,
    VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE,
    VENUE_GUEST_LIST_CONFIRMED_TEMPLATE,
    VenueGuestListCancelledByGuestPayloadSchema,
    type VenueGuestListMailCopyInput
} from '../../../src/services/outbox/venue-guest-list-renderers.js';

const shared = {
    entryId: 'entry-1',
    locale: 'pt',
    eventTitle: 'Noche de música en vivo',
    venueName: 'Parador de Ejemplo',
    occurrenceDate: '2026-12-26',
    startTime: '22:00'
};
const confirmed = {
    ...shared,
    closesDate: '2026-12-25',
    closesTime: '20:00',
    partySize: 3,
    shortCode: 'K7M4Q2'
};
const cancelledByGuest = { ...shared, guestName: 'Mariana', partySize: 2 };

function row(template: string, value: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-test',
        recipientUserId: 'user-test',
        recipientEmail: 'a@example.test',
        template,
        channel: 'email',
        payload: value,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'dedup',
        lockedBy: 'test',
        lockedUntil: new Date(),
        attempts: 0,
        providerMessageId: null,
        lastError: null,
        correlationId: null,
        createdAt: new Date(),
        updatedAt: new Date()
    };
}

function setup() {
    const resolveCopy = vi.fn((_input: VenueGuestListMailCopyInput) => ({
        subject: 'Subject',
        preview: 'Preview',
        heading: 'Heading',
        paragraphs: ['First paragraph', 'Second paragraph'],
        cta: 'Open'
    }));
    const renderers = createVenueGuestListRenderers({
        siteUrl: 'https://hospeda.test/',
        resolveCopy
    });
    return { renderers, resolveCopy };
}

function renderer(template: string) {
    const found = setup().renderers[template];
    if (!found) throw new Error(`Renderer missing: ${template}`);
    return found;
}

describe('HOS-2274 venue guest list renderers', () => {
    it('registers exactly the three templates', () => {
        expect(Object.keys(setup().renderers).sort()).toEqual(
            [
                VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE,
                VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE,
                VENUE_GUEST_LIST_CONFIRMED_TEMPLATE
            ].sort()
        );
    });

    it('confirmed: hands the closing facts to the resolver and shows the door code and the account link', async () => {
        // Arrange
        const { renderers, resolveCopy } = setup();
        // Act
        const result = await renderers[VENUE_GUEST_LIST_CONFIRMED_TEMPLATE]?.({
            row: row(VENUE_GUEST_LIST_CONFIRMED_TEMPLATE, confirmed)
        });
        const html = renderToStaticMarkup(result?.react);
        // Assert
        expect(resolveCopy).toHaveBeenCalledWith({
            locale: 'pt',
            kind: 'CONFIRMED',
            eventTitle: 'Noche de música en vivo',
            venueName: 'Parador de Ejemplo',
            occurrenceDate: '2026-12-26',
            startTime: '22:00',
            closesDate: '2026-12-25',
            closesTime: '20:00',
            partySize: 3,
            guestName: null
        });
        expect(result?.subject).toBe('Subject');
        expect(html).toContain('K7M4Q2');
        expect(html).toContain('https://hospeda.test/pt/mi-cuenta/reservas/');
    });

    it('cancelled by the venue: no door code, link to the guest account', async () => {
        const result = await renderer(VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE)({
            row: row(VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE, shared)
        });
        const html = renderToStaticMarkup(result.react);
        expect(html).not.toContain('K7M4Q2');
        expect(html).toContain('https://hospeda.test/pt/mi-cuenta/reservas/');
    });

    it('cancelled by the guest: names the display name and party size, links to the owner area', async () => {
        const { renderers, resolveCopy } = setup();
        const result = await renderers[VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE]?.({
            row: row(VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE, cancelledByGuest)
        });
        const html = renderToStaticMarkup(result?.react);
        expect(resolveCopy).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'CANCELLED_BY_GUEST',
                guestName: 'Mariana',
                partySize: 2,
                closesDate: null
            })
        );
        expect(html).toContain('https://hospeda.test/pt/mi-cuenta/comercio/');
    });

    it('the owner payload refuses an email or a door code (strict shape)', () => {
        expect(
            VenueGuestListCancelledByGuestPayloadSchema.safeParse({
                ...cancelledByGuest,
                guestEmail: 'ana@example.test'
            }).success
        ).toBe(false);
        expect(
            VenueGuestListCancelledByGuestPayloadSchema.safeParse({
                ...cancelledByGuest,
                shortCode: 'K7M4Q2'
            }).success
        ).toBe(false);
    });

    it.each([
        [VENUE_GUEST_LIST_CONFIRMED_TEMPLATE, { ...confirmed, partySize: 0 }],
        [VENUE_GUEST_LIST_CONFIRMED_TEMPLATE, { ...confirmed, startTime: '10pm' }],
        [VENUE_GUEST_LIST_CONFIRMED_TEMPLATE, { ...confirmed, locale: 'fr' }],
        [VENUE_GUEST_LIST_CANCELLED_BY_VENUE_TEMPLATE, { ...shared, occurrenceDate: 'tomorrow' }],
        [VENUE_GUEST_LIST_CANCELLED_BY_GUEST_TEMPLATE, { ...shared }]
    ])('refuses an invalid %s payload so the row fails its attempt', (template, payload) => {
        expect(() => renderer(template)({ row: row(template, payload) })).toThrow(TypeError);
    });
});
