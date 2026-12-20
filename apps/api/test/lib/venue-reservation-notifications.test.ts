/**
 * The seven reservation emails (HOS-2275).
 *
 * Properties pinned here, none of which is "an email goes out":
 *
 * - WHO GETS WHAT. A request mails the GUEST ("24 hours") and the OWNER
 *   ("new request"); the venue's decisions mail the guest; the guest's
 *   cancellation mails the owner (the other party always gets an email).
 * - THE OWNER EMAIL GOES TO THE OWNER ACCOUNT, not to anything on the venue.
 * - NO PII LEAKS: no phone, no guest email in any payload.
 * - NOTHING CAN BREAK THE REQUEST: a missing account or a transport that
 *   throws resolves to silence.
 *
 * @module test/lib/venue-reservation-notifications
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockTrySend, mockSelect, mockLocale } = vi.hoisted(() => ({
    mockTrySend: vi.fn(),
    mockSelect: vi.fn(),
    mockLocale: vi.fn()
}));

vi.mock('../../src/utils/notification-helper', () => ({ trySendNotification: mockTrySend }));
vi.mock('../../src/services/notification-recipient-locale', () => ({
    resolveRecipientLocale: mockLocale
}));
vi.mock('drizzle-orm', () => ({ eq: (_column: unknown, value: unknown) => ({ value }) }));
vi.mock('@repo/db', () => ({ getDb: () => ({ select: mockSelect }), users: {} }));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('../../src/utils/env', () => ({ env: { HOSPEDA_SITE_URL: 'https://hospeda.com.ar/' } }));

const {
    buildReservationActionUrl,
    notifyReservationAccepted,
    notifyReservationCancelledByGuest,
    notifyReservationCancelledByVenue,
    notifyReservationExpired,
    notifyReservationRejected,
    notifyReservationRequested
} = await import('../../src/lib/venue-reservation-notifications.js');

const GUEST_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const VENUE_ID = '33333333-3333-4333-8333-333333333333';

const GUEST = { id: GUEST_ID, email: 'guest@example.com', displayName: 'Lucía' };
const OWNER = { id: OWNER_ID, email: 'owner@example.com', displayName: 'Don José' };

const data = {
    reservation: {
        id: '44444444-4444-4444-8444-444444444444',
        userId: GUEST_ID,
        venueId: VENUE_ID,
        kind: 'TABLE',
        reservationDate: '2026-12-26',
        reservationTime: '21:30:00',
        partySize: 4,
        contactName: 'Lucía Fernández',
        contactPhone: '+5493442123456',
        note: 'Cumpleaños',
        shortCode: 'K7M2QX9T',
        decisionNote: 'Evento privado'
    },
    venue: { id: VENUE_ID, name: 'Parrilla Don José', slug: 'parrilla', ownerId: OWNER_ID }
} as never;

function stubDb(rows: Record<string, unknown>) {
    mockSelect.mockImplementation(() => ({
        from: () => ({
            where: (clause: { value?: string }) => ({
                limit: async () => {
                    const row = clause?.value ? rows[clause.value] : undefined;
                    return row ? [row] : [];
                }
            })
        })
    }));
}

const sent = () => mockTrySend.mock.calls.map((call) => call[0] as Record<string, unknown>);

beforeEach(() => {
    vi.clearAllMocks();
    mockTrySend.mockResolvedValue({ delivered: true });
    mockLocale.mockResolvedValue('en');
    stubDb({ [GUEST_ID]: GUEST, [OWNER_ID]: OWNER });
});

describe('who gets what', () => {
    it('a request mails the guest and the owner account, each in their own email', async () => {
        await notifyReservationRequested(data);

        const [toGuest, toOwner] = sent();
        expect(toGuest?.type).toBe('venue_reservation_requested');
        expect(toGuest?.recipientEmail).toBe(GUEST.email);
        expect(toOwner?.type).toBe('venue_reservation_new');
        expect(toOwner?.recipientEmail).toBe(OWNER.email);
        expect(toOwner?.guestName).toBe('Lucía Fernández');
        expect(toGuest?.guestName).toBeUndefined();
    });

    it.each([
        ['accepted', notifyReservationAccepted, 'venue_reservation_accepted'],
        ['rejected', notifyReservationRejected, 'venue_reservation_rejected'],
        ['expired', notifyReservationExpired, 'venue_reservation_expired'],
        [
            'cancelled by the venue',
            notifyReservationCancelledByVenue,
            'venue_reservation_cancelled_by_venue'
        ]
    ])('%s mails the guest only', async (_label, notify, type) => {
        await notify(data);

        expect(sent()).toHaveLength(1);
        expect(sent()[0]?.type).toBe(type);
        expect(sent()[0]?.recipientEmail).toBe(GUEST.email);
    });

    it('a cancellation by the guest mails the owner only', async () => {
        await notifyReservationCancelledByGuest(data);

        expect(sent()).toHaveLength(1);
        expect(sent()[0]?.type).toBe('venue_reservation_cancelled_by_guest');
        expect(sent()[0]?.recipientEmail).toBe(OWNER.email);
    });
});

describe('payload content', () => {
    it('carries the short code on the acceptance only', async () => {
        await notifyReservationAccepted(data);
        await notifyReservationRejected(data);

        const [accepted, rejected] = sent();
        expect(accepted?.shortCode).toBe('K7M2QX9T');
        expect(rejected?.shortCode).toBeUndefined();
    });

    it('never carries the guest phone, note or email', async () => {
        await notifyReservationRequested(data);
        await notifyReservationCancelledByGuest(data);

        for (const payload of sent()) {
            const text = JSON.stringify(payload);
            expect(text).not.toContain('+5493442123456');
            expect(text).not.toContain('Cumpleaños');
        }
        expect(JSON.stringify(sent()[1])).not.toContain(GUEST.email);
    });

    it('speaks the recipient locale in the subject and the link', async () => {
        await notifyReservationExpired(data);

        const payload = sent()[0];
        expect(payload?.locale).toBe('en');
        expect(String(payload?.noticeSubject)).toContain('expired');
        expect(payload?.actionUrl).toBe('https://hospeda.com.ar/en/mi-cuenta/reservas/');
        expect(payload?.reservationTime).toBe('21:30');
    });

    it('links the owner to the venue panel', () => {
        expect(
            buildReservationActionUrl({ audience: 'owner', locale: 'es', venueId: VENUE_ID })
        ).toBe(`https://hospeda.com.ar/es/mi-cuenta/comercio/venue/${VENUE_ID}/reservas/`);
    });
});

describe('failure isolation', () => {
    it('sends nothing and does not throw when the account has no row', async () => {
        stubDb({});

        await expect(notifyReservationRequested(data)).resolves.toBeUndefined();
        expect(sent()).toHaveLength(0);
    });

    it('does not throw when the transport throws', async () => {
        mockTrySend.mockRejectedValue(new Error('smtp down'));

        await expect(notifyReservationAccepted(data)).resolves.toBeUndefined();
    });

    it('still mails the owner when the guest email fails', async () => {
        mockTrySend.mockRejectedValueOnce(new Error('smtp down'));

        await notifyReservationRequested(data);

        expect(sent()).toHaveLength(2);
    });
});
