import { describe, expect, it } from 'vitest';
import {
    UNLIMITED_LIMIT_VALUE,
    VENUE_GUEST_ACTIVE_STATUSES,
    VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS,
    VenueGuestEntryStatusEnum,
    VenueGuestListConfigInputSchema,
    VenueGuestListCsvRowSchema,
    VenueGuestListErrorReasonEnum,
    VenueGuestListErrorReasonSchema,
    VenueGuestListMarkInputSchema,
    VenueGuestListPublicStatusSchema,
    VenueGuestListRegisterInputSchema,
    VenueGuestListRowSchema
} from '../../../src/index.js';

const UUID = '3f8b6f1e-2c1d-4b0a-9a55-0e6d6f0a1b2c';

describe('VenueGuestListConfigInputSchema', () => {
    it('applies the defaults (3 companions, close at start, open)', () => {
        // Arrange / Act
        const parsed = VenueGuestListConfigInputSchema.parse({ capacity: 100 });

        // Assert
        expect(parsed).toEqual({
            capacity: 100,
            closesBeforeStartMinutes: 0,
            maxCompanions: VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS,
            isOpen: true
        });
    });

    it('accepts the unlimited sentinel as capacity (AC-3)', () => {
        const result = VenueGuestListConfigInputSchema.safeParse({
            capacity: UNLIMITED_LIMIT_VALUE
        });
        expect(result.success).toBe(true);
    });

    it.each([0, -1, 1.5, UNLIMITED_LIMIT_VALUE + 1])('rejects capacity %s', (capacity) => {
        expect(VenueGuestListConfigInputSchema.safeParse({ capacity }).success).toBe(false);
    });

    it.each([-1, 11, 2.5])('rejects maxCompanions %s', (maxCompanions) => {
        expect(
            VenueGuestListConfigInputSchema.safeParse({ capacity: 10, maxCompanions }).success
        ).toBe(false);
    });

    it.each([0, 10])('accepts maxCompanions %s (bounds)', (maxCompanions) => {
        expect(
            VenueGuestListConfigInputSchema.safeParse({ capacity: 10, maxCompanions }).success
        ).toBe(true);
    });

    it.each([-1, 1441])('rejects closesBeforeStartMinutes %s', (closesBeforeStartMinutes) => {
        expect(
            VenueGuestListConfigInputSchema.safeParse({ capacity: 10, closesBeforeStartMinutes })
                .success
        ).toBe(false);
    });
});

describe('VenueGuestListRegisterInputSchema', () => {
    it('defaults companions to 0', () => {
        const parsed = VenueGuestListRegisterInputSchema.parse({
            eventId: UUID,
            date: '2026-12-25'
        });
        expect(parsed.companions).toBe(0);
    });

    it('rejects a malformed date and an out-of-range companions value', () => {
        expect(
            VenueGuestListRegisterInputSchema.safeParse({ eventId: UUID, date: '25/12/2026' })
                .success
        ).toBe(false);
        expect(
            VenueGuestListRegisterInputSchema.safeParse({
                eventId: UUID,
                date: '2026-12-25',
                companions: 11
            }).success
        ).toBe(false);
    });

    it('rejects a non-uuid event id', () => {
        expect(
            VenueGuestListRegisterInputSchema.safeParse({ eventId: 'x', date: '2026-12-25' })
                .success
        ).toBe(false);
    });
});

describe('VenueGuestListMarkInputSchema', () => {
    it.each(['check_in', 'no_show', 'cancel'])('accepts %s', (action) => {
        expect(VenueGuestListMarkInputSchema.safeParse({ action }).success).toBe(true);
    });

    it('rejects an unknown action', () => {
        expect(VenueGuestListMarkInputSchema.safeParse({ action: 'delete' }).success).toBe(false);
    });
});

describe('privacy shapes', () => {
    it('the venue row strips userId and email even if the source carries them', () => {
        // Arrange
        const source = {
            id: UUID,
            displayName: 'Ana',
            partySize: 2,
            status: VenueGuestEntryStatusEnum.CONFIRMED,
            shortCode: 'AB12CD34',
            registeredAt: '2026-12-01T10:00:00.000Z',
            checkedInAt: null,
            userId: UUID,
            email: 'ana@example.com'
        };

        // Act
        const parsed = VenueGuestListRowSchema.parse(source);

        // Assert
        expect(parsed).not.toHaveProperty('userId');
        expect(parsed).not.toHaveProperty('email');
    });

    it('the public status carries no counts', () => {
        const parsed = VenueGuestListPublicStatusSchema.parse({
            open: true,
            full: false,
            closesAt: '2026-12-25T23:00:00.000-03:00',
            maxCompanions: 3,
            confirmedCount: 40
        });
        expect(parsed).not.toHaveProperty('confirmedCount');
    });

    it('the CSV row has exactly the four fixed columns', () => {
        const parsed = VenueGuestListCsvRowSchema.parse({
            name: 'Ana',
            party_size: 2,
            status: VenueGuestEntryStatusEnum.CONFIRMED,
            registered_at: '2026-12-01 10:00',
            email: 'ana@example.com'
        });
        expect(Object.keys(parsed)).toEqual(['name', 'party_size', 'status', 'registered_at']);
    });
});

describe('enums', () => {
    it('only CONFIRMED and CHECKED_IN hold places', () => {
        expect([...VENUE_GUEST_ACTIVE_STATUSES].sort()).toEqual(['CHECKED_IN', 'CONFIRMED']);
    });

    it('exposes the five error reasons of the spec', () => {
        expect(Object.values(VenueGuestListErrorReasonEnum).sort()).toEqual([
            'ALREADY_REGISTERED',
            'EMAIL_NOT_VERIFIED',
            'EVENT_HAS_ACTIVE_ENTRIES',
            'LIST_CLOSED',
            'LIST_FULL'
        ]);
        expect(VenueGuestListErrorReasonSchema.safeParse('LIST_FULL').success).toBe(true);
        expect(VenueGuestListErrorReasonSchema.safeParse('NOPE').success).toBe(false);
    });
});
