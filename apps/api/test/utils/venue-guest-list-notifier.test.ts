import { beforeEach, describe, expect, it, vi } from 'vitest';

// The global test setup mocks `@repo/db`; the dedup-key builder is pure and must be the real one.
vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return { ...actual };
});

import {
    computeGuestListClosing,
    createVenueGuestListNotifier,
    type VenueGuestListMailContext,
    type VenueGuestListNotifierPorts,
    type VenueGuestListOutboxMail
} from '../../src/utils/venue-guest-list/notifier';

const context: VenueGuestListMailContext = {
    entryId: 'entry-1',
    guestUserId: 'guest-1',
    guestEmail: 'ana@example.test',
    guestName: 'Ana',
    partySize: 3,
    shortCode: 'K7M4Q2',
    occurrenceDate: '2026-12-26',
    startTime: '22:00',
    closesBeforeStartMinutes: 60,
    eventTitle: 'Noche de música en vivo',
    venueName: 'Parador de Ejemplo',
    ownerUserId: 'owner-1',
    ownerEmail: 'owner@example.test'
};

function setup(over: Partial<VenueGuestListNotifierPorts> = {}) {
    const sent: VenueGuestListOutboxMail[] = [];
    const ports: VenueGuestListNotifierPorts = {
        readContext: vi.fn(async () => context),
        readLocale: vi.fn(async ({ email }) => (email === 'owner@example.test' ? 'en' : 'pt')),
        enqueue: vi.fn(async (mail) => {
            sent.push(mail);
        }),
        ...over
    };
    return { sent, ports, notifier: createVenueGuestListNotifier(ports) };
}

describe('computeGuestListClosing', () => {
    it('subtracts the offset from the start on the same day', () => {
        expect(
            computeGuestListClosing({
                occurrenceDate: '2026-12-26',
                startTime: '22:00',
                closesBeforeStartMinutes: 90
            })
        ).toEqual({ closesDate: '2026-12-26', closesTime: '20:30' });
    });

    it('closes at the start with a zero offset and ignores seconds', () => {
        expect(
            computeGuestListClosing({
                occurrenceDate: '2026-12-26',
                startTime: '22:00:00',
                closesBeforeStartMinutes: 0
            })
        ).toEqual({ closesDate: '2026-12-26', closesTime: '22:00' });
    });

    it('lands on the previous day when the offset crosses midnight, across a year boundary too', () => {
        expect(
            computeGuestListClosing({
                occurrenceDate: '2027-01-01',
                startTime: '01:00',
                closesBeforeStartMinutes: 120
            })
        ).toEqual({ closesDate: '2026-12-31', closesTime: '23:00' });
    });
});

describe('createVenueGuestListNotifier', () => {
    beforeEach(() => vi.clearAllMocks());

    it('confirmed: mails the tourist with the closing time, party size and door code in their language', async () => {
        const { sent, notifier } = setup();

        await notifier.confirmed({ entryId: 'entry-1' });

        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
            recipientUserId: 'guest-1',
            recipientEmail: 'ana@example.test',
            template: 'venue.guest-list-confirmed',
            payload: {
                entryId: 'entry-1',
                locale: 'pt',
                eventTitle: 'Noche de música en vivo',
                venueName: 'Parador de Ejemplo',
                occurrenceDate: '2026-12-26',
                startTime: '22:00',
                closesDate: '2026-12-26',
                closesTime: '21:00',
                partySize: 3,
                shortCode: 'K7M4Q2'
            }
        });
    });

    it('cancelledByVenue: mails the tourist with no door code and no party data', async () => {
        const { sent, notifier } = setup();

        await notifier.cancelledByVenue({ entryId: 'entry-1' });

        expect(sent[0]?.template).toBe('venue.guest-list-cancelled-by-venue');
        expect(sent[0]?.recipientUserId).toBe('guest-1');
        expect(sent[0]?.payload).not.toHaveProperty('shortCode');
        expect(sent[0]?.payload).not.toHaveProperty('partySize');
    });

    it('cancelledByGuest: mails the OWNER with the display name and party size, never the guest email or the code', async () => {
        const { sent, notifier } = setup();

        await notifier.cancelledByGuest({ entryId: 'entry-1' });

        expect(sent[0]).toMatchObject({
            recipientUserId: 'owner-1',
            recipientEmail: 'owner@example.test',
            template: 'venue.guest-list-cancelled-by-guest',
            payload: { locale: 'en', guestName: 'Ana', partySize: 3 }
        });
        const serialized = JSON.stringify(sent[0]);
        expect(serialized).not.toContain('ana@example.test');
        expect(serialized).not.toContain('K7M4Q2');
    });

    it('builds one dedup key per (recipient, template, entry)', async () => {
        const { sent, notifier } = setup();

        await notifier.confirmed({ entryId: 'entry-1' });
        await notifier.confirmed({ entryId: 'entry-1' });
        await notifier.cancelledByVenue({ entryId: 'entry-1' });

        expect(sent[0]?.dedupKey).toBe(sent[1]?.dedupKey);
        expect(sent[2]?.dedupKey).not.toBe(sent[0]?.dedupKey);
    });

    it('skips an entry that is gone or a recipient with no email, without throwing', async () => {
        const gone = setup({ readContext: vi.fn(async () => null) });
        const noEmail = setup({
            readContext: vi.fn(async () => ({ ...context, guestEmail: null }))
        });

        await expect(gone.notifier.confirmed({ entryId: 'x' })).resolves.toBeUndefined();
        await expect(noEmail.notifier.confirmed({ entryId: 'entry-1' })).resolves.toBeUndefined();

        expect(gone.sent).toHaveLength(0);
        expect(noEmail.sent).toHaveLength(0);
    });

    it('never rejects when the outbox write fails (fire-and-forget safe)', async () => {
        const { notifier } = setup({
            enqueue: vi.fn(async () => {
                throw new Error('db down');
            })
        });

        await expect(notifier.cancelledByGuest({ entryId: 'entry-1' })).resolves.toBeUndefined();
    });
});
