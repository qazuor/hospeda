/**
 * Schemas of venue reservations (HOS-2275): E.164 phone normalisation, the
 * strict request body, the settings bounds, the availability answer that never
 * carries a count, and the owner view that never carries an email.
 */
import { describe, expect, it } from 'vitest';
import {
    normalizeVenueReservationPhone,
    VenueReservationAvailabilityQuerySchema,
    VenueReservationAvailabilitySchema,
    VenueReservationDecisionBodySchema,
    VenueReservationOwnerViewSchema,
    VenueReservationRequestBodySchema,
    VenueReservationSettingsBodySchema,
    VenueReservationStatusEnum
} from '../../../src/index';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';

const request = (over: Record<string, unknown> = {}) => ({
    venueId: VENUE_ID,
    kind: 'TABLE',
    date: '2026-12-26',
    time: '21:00',
    partySize: 4,
    phone: '+54 9 3442 12-3456',
    ...over
});

describe('normalizeVenueReservationPhone', () => {
    it.each([
        ['+54 9 3442 12-3456', '+5493442123456'],
        ['+54 (9) 3442 123.456', '+5493442123456'],
        ['0034 600 123 456', '+34600123456'],
        ['  +1 415 555 2671  ', '+14155552671']
    ])('normalises %s to %s', (input, expected) => {
        expect(normalizeVenueReservationPhone({ input })).toBe(expected);
    });

    it.each([
        ['no country code', '3442 123456'],
        ['letters', '+54 9 3442 abc456'],
        ['too short', '+54 123'],
        ['too long', '+54 9 3442 1234567890123'],
        ['leading zero after plus', '+0 3442 123456'],
        ['empty', '']
    ])('rejects %s', (_label, input) => {
        expect(normalizeVenueReservationPhone({ input })).toBeNull();
    });
});

describe('VenueReservationRequestBodySchema', () => {
    it('parses a valid body and normalises the phone', () => {
        const parsed = VenueReservationRequestBodySchema.parse(request({ note: '  Cumple  ' }));
        expect(parsed.phone).toBe('+5493442123456');
        expect(parsed.note).toBe('Cumple');
    });

    it('turns an empty note into no note', () => {
        expect(
            VenueReservationRequestBodySchema.parse(request({ note: '   ' })).note
        ).toBeUndefined();
    });

    it.each([0, 51, 2.5, -1])('rejects party size %s (AC-11)', (partySize) => {
        expect(VenueReservationRequestBodySchema.safeParse(request({ partySize })).success).toBe(
            false
        );
    });

    it.each([1, 50])('accepts the party size bound %s', (partySize) => {
        expect(VenueReservationRequestBodySchema.safeParse(request({ partySize })).success).toBe(
            true
        );
    });

    it('rejects a phone with no country code', () => {
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ phone: '3442 123456' })).success
        ).toBe(false);
    });

    it('rejects a note over 300 characters', () => {
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ note: 'x'.repeat(301) })).success
        ).toBe(false);
    });

    it.each([
        'status',
        'userId',
        'expiresAt',
        'shortCode',
        'email'
    ])('rejects an injected %s key (strict body)', (key) => {
        const result = VenueReservationRequestBodySchema.safeParse(request({ [key]: 'x' }));
        expect(result.success).toBe(false);
    });

    it('rejects a malformed date and time', () => {
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ date: '26/12/2026' })).success
        ).toBe(false);
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ time: '25:00' })).success
        ).toBe(false);
    });

    it('rejects an unknown kind', () => {
        expect(VenueReservationRequestBodySchema.safeParse(request({ kind: 'BOX' })).success).toBe(
            false
        );
    });
});

describe('VenueReservationSettingsBodySchema', () => {
    it.each([0, 5001, 1.5, -3])('rejects a capacity of %s', (totalCapacity) => {
        expect(
            VenueReservationSettingsBodySchema.safeParse({ totalCapacity, isEnabled: true }).success
        ).toBe(false);
    });

    it.each([1, 40, 5000])('accepts a capacity of %s', (totalCapacity) => {
        expect(
            VenueReservationSettingsBodySchema.safeParse({ totalCapacity, isEnabled: true }).success
        ).toBe(true);
    });

    it('defaults isEnabled to true and rejects extra keys', () => {
        expect(VenueReservationSettingsBodySchema.parse({ totalCapacity: 10 }).isEnabled).toBe(
            true
        );
        expect(
            VenueReservationSettingsBodySchema.safeParse({ totalCapacity: 10, status: 'x' }).success
        ).toBe(false);
    });
});

describe('VenueReservationDecisionBodySchema', () => {
    it('accepts an empty body and an optional note, nothing else', () => {
        expect(VenueReservationDecisionBodySchema.safeParse({}).success).toBe(true);
        expect(VenueReservationDecisionBodySchema.parse({ note: 'Lleno' }).note).toBe('Lleno');
        expect(VenueReservationDecisionBodySchema.safeParse({ note: 'x', extra: 1 }).success).toBe(
            false
        );
    });
});

describe('availability (AC-15)', () => {
    it('is exactly { date, available } and refuses a count or a capacity', () => {
        expect(
            VenueReservationAvailabilitySchema.safeParse({ date: '2026-12-26', available: true })
                .success
        ).toBe(true);
        expect(
            VenueReservationAvailabilitySchema.safeParse({
                date: '2026-12-26',
                available: true,
                remaining: 4
            }).success
        ).toBe(false);
        expect(
            VenueReservationAvailabilitySchema.safeParse({
                date: '2026-12-26',
                available: true,
                totalCapacity: 40
            }).success
        ).toBe(false);
    });

    it('coerces the query string party size', () => {
        const parsed = VenueReservationAvailabilityQuerySchema.parse({
            date: '2026-12-26',
            partySize: '4'
        });
        expect(parsed.partySize).toBe(4);
        expect(
            VenueReservationAvailabilityQuerySchema.safeParse({
                date: '2026-12-26',
                partySize: '99'
            }).success
        ).toBe(false);
    });
});

describe('VenueReservationOwnerViewSchema (AC-17)', () => {
    it('declares no email and no account id', () => {
        const keys = Object.keys(VenueReservationOwnerViewSchema.shape);
        expect(keys).toContain('contactName');
        expect(keys).toContain('contactPhone');
        expect(keys).toContain('contactPhoneDisplay');
        expect(keys).toContain('note');
        expect(keys).toContain('shortCode');
        expect(keys).toContain('noShowCount');
        expect(keys).not.toContain('email');
        expect(keys).not.toContain('userId');
    });
});

describe('VenueReservationStatusEnum', () => {
    it('has the eight states of the common machine', () => {
        expect(Object.values(VenueReservationStatusEnum).sort()).toEqual(
            [
                'CANCELLED_BY_GUEST',
                'CANCELLED_BY_VENUE',
                'CHECKED_IN',
                'CONFIRMED',
                'EXPIRED',
                'NO_SHOW',
                'REJECTED',
                'REQUESTED'
            ].sort()
        );
    });
});
