/**
 * HOS-2277: the three group emails, wired in `venue-reservation-notifications`.
 *
 * - A join mails the ORGANIZER ("X confirmed") and the MEMBER ("you are in"), never
 *   the venue owner.
 * - A cancelled group mails EVERY member who had confirmed, with the wording of who
 *   cancelled; an ordinary reservation, or a group nobody joined, sends nothing.
 * - The venue never receives a member's email, and no payload carries an email, a
 *   phone or a pass code. The group name travels as plain text (the template escapes it).
 * - Nothing can break the request: a missing account or a failing transport resolves
 *   to silence, and one failing member does not stop the others.
 *
 * @module test/lib/venue-group-notifications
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

const { notifyGroupCancelled, notifyGroupJoined } = await import(
    '../../src/lib/venue-reservation-notifications.js'
);

const ORGANIZER_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const VENUE_ID = '33333333-3333-4333-8333-333333333333';
const MEMBER_A = '44444444-4444-4444-8444-444444444444';
const MEMBER_B = '55555555-5555-4555-8555-555555555555';

const ACCOUNTS: Record<string, unknown> = {
    [ORGANIZER_ID]: { id: ORGANIZER_ID, email: 'sofi@example.com', displayName: 'Sofi' },
    [OWNER_ID]: { id: OWNER_ID, email: 'owner@example.com', displayName: 'Don José' },
    [MEMBER_A]: { id: MEMBER_A, email: 'marta@example.com', displayName: 'Marta' },
    [MEMBER_B]: { id: MEMBER_B, email: 'pedro@example.com', displayName: 'Pedro' }
};

const venue = { id: VENUE_ID, name: 'Parrilla Don José', slug: 'parrilla', ownerId: OWNER_ID };

const joinResult = {
    membership: {
        id: '66666666-6666-4666-8666-666666666666',
        groupName: '<b>Despedida</b> de Sofi',
        venueName: 'Parrilla Don José',
        venueSlug: 'parrilla',
        date: '2026-12-26',
        time: '21:00',
        status: 'CONFIRMED'
    },
    organizerId: ORGANIZER_ID,
    memberName: 'Marta',
    venue
} as never;

const cancelled = (members: Array<{ userId: string; displayName: string | null }>) =>
    ({
        reservation: {
            id: '77777777-7777-4777-8777-777777777777',
            userId: ORGANIZER_ID,
            venueId: VENUE_ID,
            groupName: 'Despedida de Sofi',
            reservationDate: '2026-12-26',
            reservationTime: '21:00:00',
            partySize: 6,
            contactName: 'Sofi',
            contactPhone: '+5493442123456'
        },
        venue,
        affectedMembers: members
    }) as never;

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
    mockLocale.mockResolvedValue('es');
    stubDb(ACCOUNTS);
});

describe('notifyGroupJoined', () => {
    it('mails the organizer that the member confirmed and the member that they are in', async () => {
        // Act
        await notifyGroupJoined({ memberId: MEMBER_A, result: joinResult });

        // Assert
        const [toOrganizer, toMember] = sent();
        expect(sent()).toHaveLength(2);
        expect(toOrganizer?.type).toBe('venue_group_joined');
        expect(toOrganizer?.recipientEmail).toBe('sofi@example.com');
        expect(toOrganizer?.memberName).toBe('Marta');
        expect(toMember?.type).toBe('venue_group_member_confirmed');
        expect(toMember?.recipientEmail).toBe('marta@example.com');
    });

    it('never mails the venue owner and never carries an email, a phone or a pass', async () => {
        // Act
        await notifyGroupJoined({ memberId: MEMBER_A, result: joinResult });

        // Assert
        expect(sent().map((p) => p.recipientEmail)).not.toContain('owner@example.com');
        for (const payload of sent()) {
            const text = JSON.stringify({ ...payload, recipientEmail: undefined });
            expect(text).not.toMatch(/@example\.com/);
            expect(text).not.toContain('+5493442123456');
            expect(text).not.toMatch(/passCode|qr/i);
        }
    });

    it('passes the group name as plain text for the template to escape', async () => {
        // Act
        await notifyGroupJoined({ memberId: MEMBER_A, result: joinResult });

        // Assert
        expect(sent()[0]?.groupName).toBe('<b>Despedida</b> de Sofi');
        expect(sent()[0]?.venueName).toBe('Parrilla Don José');
        expect(sent()[0]?.serviceDate).toBe('2026-12-26');
        expect(sent()[0]?.arrivalTime).toBe('21:00');
    });

    it('speaks each recipient locale in the subject and links to their reservations', async () => {
        // Arrange
        mockLocale.mockResolvedValue('en');

        // Act
        await notifyGroupJoined({ memberId: MEMBER_A, result: joinResult });

        // Assert
        expect(sent()[0]?.locale).toBe('en');
        expect(String(sent()[0]?.noticeSubject)).toContain('Marta');
        expect(sent()[0]?.actionUrl).toBe('https://hospeda.com.ar/en/mi-cuenta/reservas/');
    });

    it('does not throw, and still mails the member, when the organizer has no account row', async () => {
        // Arrange
        stubDb({ [MEMBER_A]: ACCOUNTS[MEMBER_A] });

        // Act
        await expect(
            notifyGroupJoined({ memberId: MEMBER_A, result: joinResult })
        ).resolves.toBeUndefined();

        // Assert
        expect(sent()).toHaveLength(1);
        expect(sent()[0]?.type).toBe('venue_group_member_confirmed');
    });

    it('does not throw when the transport throws', async () => {
        // Arrange
        mockTrySend.mockRejectedValue(new Error('smtp down'));

        // Act / Assert
        await expect(
            notifyGroupJoined({ memberId: MEMBER_A, result: joinResult })
        ).resolves.toBeUndefined();
    });
});

describe('notifyGroupCancelled', () => {
    it('mails every released member, with who cancelled', async () => {
        // Act
        await notifyGroupCancelled({
            data: cancelled([
                { userId: MEMBER_A, displayName: 'Marta' },
                { userId: MEMBER_B, displayName: 'Pedro' }
            ]),
            cancelledBy: 'VENUE'
        });

        // Assert
        expect(sent()).toHaveLength(2);
        expect(sent().map((p) => p.recipientEmail)).toEqual([
            'marta@example.com',
            'pedro@example.com'
        ]);
        for (const payload of sent()) {
            expect(payload.type).toBe('venue_group_cancelled');
            expect(payload.cancelledBy).toBe('VENUE');
            expect(payload.groupName).toBe('Despedida de Sofi');
        }
    });

    it('words an organizer cancellation differently', async () => {
        // Act
        await notifyGroupCancelled({
            data: cancelled([{ userId: MEMBER_A, displayName: 'Marta' }]),
            cancelledBy: 'ORGANIZER'
        });
        await notifyGroupCancelled({
            data: cancelled([{ userId: MEMBER_A, displayName: 'Marta' }]),
            cancelledBy: 'VENUE'
        });

        // Assert
        const [byOrganizer, byVenue] = sent();
        expect(byOrganizer?.cancelledBy).toBe('ORGANIZER');
        expect(byVenue?.cancelledBy).toBe('VENUE');
        expect(byOrganizer?.noticeSubject).not.toBe(byVenue?.noticeSubject);
    });

    it('never mails the organizer, the owner or anybody outside the released members', async () => {
        // Act
        await notifyGroupCancelled({
            data: cancelled([{ userId: MEMBER_A, displayName: 'Marta' }]),
            cancelledBy: 'VENUE'
        });

        // Assert
        expect(sent().map((p) => p.recipientEmail)).toEqual(['marta@example.com']);
    });

    it('sends nothing for an ordinary reservation or a group nobody joined', async () => {
        // Arrange
        const ordinary = cancelled([{ userId: MEMBER_A, displayName: 'Marta' }]) as {
            reservation: { groupName: string | null };
        };
        ordinary.reservation.groupName = null;

        // Act
        await notifyGroupCancelled({ data: ordinary as never, cancelledBy: 'VENUE' });
        await notifyGroupCancelled({ data: cancelled([]), cancelledBy: 'VENUE' });

        // Assert
        expect(sent()).toHaveLength(0);
    });

    it('one failing member does not stop the others', async () => {
        // Arrange
        mockTrySend.mockRejectedValueOnce(new Error('smtp down'));

        // Act
        await expect(
            notifyGroupCancelled({
                data: cancelled([
                    { userId: MEMBER_A, displayName: 'Marta' },
                    { userId: MEMBER_B, displayName: 'Pedro' }
                ]),
                cancelledBy: 'VENUE'
            })
        ).resolves.toBeUndefined();

        // Assert
        expect(sent()).toHaveLength(2);
    });
});
