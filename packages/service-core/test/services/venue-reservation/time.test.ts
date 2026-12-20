/**
 * Pure date rules of venue reservations (HOS-2275): the booking window, the
 * `expires_at` math, the guest cancel cutoff, the arrival instant across
 * midnight and the 90-day anonymization cutoff. `now` is always injected.
 */
import { describe, expect, it } from 'vitest';
import {
    addDaysToDate,
    anonymizationCutoffDate,
    canGuestStillCancel,
    computeExpiresAt,
    isWithinBookingWindow,
    resolveArrival,
    toBuenosAiresDate
} from '../../../src/services/venue-reservation/time';

const HOUR = 3_600_000;
const at = (iso: string) => new Date(iso);

describe('computeExpiresAt', () => {
    it('is requestedAt + 24h when the arrival is far away', () => {
        const requestedAt = at('2026-12-20T12:00:00Z');
        const arrival = at('2026-12-28T00:00:00Z');
        expect(computeExpiresAt({ requestedAt, arrival }).toISOString()).toBe(
            '2026-12-21T12:00:00.000Z'
        );
    });

    it('is arrival - 1h when that comes first', () => {
        const requestedAt = at('2026-12-20T12:00:00Z');
        const arrival = at('2026-12-20T16:00:00Z');
        expect(computeExpiresAt({ requestedAt, arrival }).toISOString()).toBe(
            '2026-12-20T15:00:00.000Z'
        );
    });

    it('is strictly after requestedAt for the earliest allowed request (arrival = now + 2h)', () => {
        const requestedAt = at('2026-12-20T12:00:00Z');
        const arrival = new Date(requestedAt.getTime() + 2 * HOUR);
        const expiresAt = computeExpiresAt({ requestedAt, arrival });
        expect(expiresAt.getTime()).toBeGreaterThan(requestedAt.getTime());
        expect(expiresAt.getTime() - requestedAt.getTime()).toBe(HOUR);
    });
});

describe('isWithinBookingWindow', () => {
    const now = at('2026-12-20T12:00:00Z');

    it.each([
        ['one minute short of 2h', new Date(now.getTime() + 2 * HOUR - 60_000), false],
        ['exactly 2h', new Date(now.getTime() + 2 * HOUR), true],
        ['exactly 60 days', new Date(now.getTime() + 60 * 24 * HOUR), true],
        ['one minute over 60 days', new Date(now.getTime() + 60 * 24 * HOUR + 60_000), false],
        ['the past', new Date(now.getTime() - HOUR), false]
    ])('%s -> %s', (_label, arrival, expected) => {
        expect(isWithinBookingWindow({ now, arrival })).toBe(expected);
    });
});

describe('canGuestStillCancel', () => {
    const arrival = at('2026-12-26T21:00:00Z');

    it('allows up to 2h before, inclusive', () => {
        expect(canGuestStillCancel({ now: new Date(arrival.getTime() - 2 * HOUR), arrival })).toBe(
            true
        );
    });

    it('refuses one second past the cutoff', () => {
        expect(
            canGuestStillCancel({ now: new Date(arrival.getTime() - 2 * HOUR + 1000), arrival })
        ).toBe(false);
    });
});

describe('resolveArrival', () => {
    const nightlife = {
        timezone: 'America/Argentina/Buenos_Aires',
        days: {
            mon: { closed: true, shifts: [] },
            tue: { closed: true, shifts: [] },
            wed: { closed: true, shifts: [] },
            thu: { closed: true, shifts: [] },
            fri: { closed: false, shifts: [{ open: '22:00', close: '04:00' }] },
            sat: { closed: false, shifts: [{ open: '22:00', close: '04:00' }] },
            sun: { closed: true, shifts: [] }
        }
    };

    it('reads the time on the service date at UTC-3 when no hours are loaded', () => {
        const result = resolveArrival({ reservationDate: '2026-12-25', reservationTime: '21:30' });
        expect(result.ok && result.arrival.toISOString()).toBe('2026-12-26T00:30:00.000Z');
    });

    it('keeps a before-midnight arrival on the service date', () => {
        // 2026-12-25 is a Friday.
        const result = resolveArrival({
            reservationDate: '2026-12-25',
            reservationTime: '23:00',
            openingHours: nightlife
        });
        expect(result.ok && result.arrival.toISOString()).toBe('2026-12-26T02:00:00.000Z');
    });

    it('moves an after-midnight arrival of a wrapping shift to the NEXT calendar day', () => {
        const result = resolveArrival({
            reservationDate: '2026-12-25',
            reservationTime: '01:30',
            openingHours: nightlife
        });
        // 01:30 on Saturday the 26th, Buenos Aires.
        expect(result.ok && result.arrival.toISOString()).toBe('2026-12-26T04:30:00.000Z');
    });

    it('refuses a time between the close and the open of the night', () => {
        const result = resolveArrival({
            reservationDate: '2026-12-25',
            reservationTime: '12:00',
            openingHours: nightlife
        });
        expect(result).toEqual({ ok: false, reason: 'OUTSIDE_OPENING_HOURS' });
    });

    it('refuses a closed day', () => {
        // 2026-12-23 is a Wednesday.
        const result = resolveArrival({
            reservationDate: '2026-12-23',
            reservationTime: '23:00',
            openingHours: nightlife
        });
        expect(result).toEqual({ ok: false, reason: 'OUTSIDE_OPENING_HOURS' });
    });
});

describe('toBuenosAiresDate and anonymizationCutoffDate', () => {
    it('reads the Buenos Aires calendar day, not the UTC one', () => {
        expect(toBuenosAiresDate({ instant: at('2026-12-20T02:00:00Z') })).toBe('2026-12-19');
        expect(toBuenosAiresDate({ instant: at('2026-12-20T03:00:00Z') })).toBe('2026-12-20');
    });

    it('is the Buenos Aires date 90 days ago', () => {
        expect(anonymizationCutoffDate({ now: at('2026-12-20T12:00:00Z') })).toBe('2026-09-21');
    });

    it('adds days in UTC arithmetic across a month end', () => {
        expect(addDaysToDate({ date: '2026-12-31', days: 1 })).toBe('2027-01-01');
    });
});
