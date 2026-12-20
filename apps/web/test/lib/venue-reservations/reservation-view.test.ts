/**
 * @file reservation-view.test.ts
 * @description Pure view rules of venue reservations (HOS-2275): the guest's 2 hour
 * cancel cutoff, the booking window, the owner's per-status actions, the grouping
 * by arrival time and the reading of the stable API reasons.
 */

import { describe, expect, it } from 'vitest';
import {
    arDateOf,
    arrivalInstantMs,
    bookingWindow,
    canGuestCancel,
    groupByArrivalTime,
    isDateInBookingWindow,
    isTooLateToCancel,
    type OwnerReservation,
    ownerActionsFor,
    RESERVATION_STATUS_TONE,
    RESERVATION_STATUSES,
    readReservationReason,
    shiftServiceDate
} from '@/lib/venue-reservations/reservation-view';

const HOUR = 3_600_000;

/** A guest reservation arriving `hoursFromNow` hours after `now`, in Buenos Aires terms. */
function arrivingIn({
    now,
    hoursFromNow,
    status = 'CONFIRMED' as const
}: {
    readonly now: Date;
    readonly hoursFromNow: number;
    readonly status?: 'REQUESTED' | 'CONFIRMED' | 'REJECTED';
}) {
    const arrival = new Date(now.getTime() + hoursFromNow * HOUR);
    const local = new Date(arrival.getTime() - 3 * HOUR).toISOString();
    return {
        status,
        reservationDate: local.slice(0, 10),
        reservationTime: local.slice(11, 16)
    };
}

describe('canGuestCancel (2 hour cutoff, owner decision OQ-2)', () => {
    const now = new Date('2026-12-20T15:00:00Z');

    it('allows cancelling well before the cutoff', () => {
        // Arrange
        const reservation = arrivingIn({ now, hoursFromNow: 6 });

        // Act / Assert
        expect(canGuestCancel({ reservation, now })).toBe(true);
    });

    it('allows cancelling just before the cutoff', () => {
        const reservation = arrivingIn({ now, hoursFromNow: 2.5 });
        expect(canGuestCancel({ reservation, now })).toBe(true);
    });

    it('refuses cancelling inside the last 2 hours', () => {
        const reservation = arrivingIn({ now, hoursFromNow: 1.5 });
        expect(canGuestCancel({ reservation, now })).toBe(false);
    });

    it('refuses exactly at the cutoff', () => {
        const reservation = arrivingIn({ now, hoursFromNow: 2 });
        expect(canGuestCancel({ reservation, now })).toBe(false);
    });

    it('never offers cancel for a reservation that is already closed', () => {
        const reservation = arrivingIn({ now, hoursFromNow: 24, status: 'REJECTED' });
        expect(canGuestCancel({ reservation, now })).toBe(false);
    });

    it('offers cancel for a pending request too', () => {
        const reservation = arrivingIn({ now, hoursFromNow: 24, status: 'REQUESTED' });
        expect(canGuestCancel({ reservation, now })).toBe(true);
    });
});

describe('arrivalInstantMs', () => {
    it('reads the service date in Buenos Aires (UTC-03:00)', () => {
        expect(arrivalInstantMs({ date: '2026-12-20', time: '21:00' })).toBe(
            Date.parse('2026-12-21T00:00:00Z')
        );
    });

    it('accepts the HH:MM:SS a stored time can carry', () => {
        expect(arrivalInstantMs({ date: '2026-12-20', time: '21:00:00' })).toBe(
            Date.parse('2026-12-21T00:00:00Z')
        );
    });
});

describe('booking window (now + 2h .. now + 60 days)', () => {
    const now = new Date('2026-12-20T15:00:00Z');

    it('starts on the date of now plus 2 hours and ends 60 days ahead', () => {
        expect(bookingWindow({ now })).toEqual({ min: '2026-12-20', max: '2027-02-18' });
    });

    it('rolls the first date over when now plus 2 hours crosses midnight in Buenos Aires', () => {
        // 01:30Z is 22:30 the day before in Buenos Aires; plus 2h it is 00:30 of the next day.
        const lateNow = new Date('2026-12-20T01:30:00Z');
        expect(arDateOf({ instant: lateNow })).toBe('2026-12-19');
        expect(bookingWindow({ now: lateNow }).min).toBe('2026-12-20');
    });

    it.each([
        ['2026-12-19', false],
        ['2026-12-20', true],
        ['2027-02-18', true],
        ['2027-02-19', false],
        ['', false],
        ['20/12/2026', false]
    ])('isDateInBookingWindow(%s) is %s', (date, expected) => {
        expect(isDateInBookingWindow({ date, now })).toBe(expected);
    });
});

describe('ownerActionsFor mirrors the API transition table', () => {
    it.each([
        ['REQUESTED', ['accept', 'reject', 'cancel']],
        ['CONFIRMED', ['check-in', 'no-show', 'cancel']],
        ['REJECTED', []],
        ['EXPIRED', []],
        ['CANCELLED_BY_GUEST', []],
        ['CANCELLED_BY_VENUE', []],
        ['CHECKED_IN', []],
        ['NO_SHOW', []]
    ] as const)('%s offers %j', (status, expected) => {
        expect(ownerActionsFor({ status })).toEqual(expected);
    });

    it('paints every status with a tone (the word always renders as well)', () => {
        for (const status of RESERVATION_STATUSES) {
            expect(RESERVATION_STATUS_TONE[status]).toBeTruthy();
        }
    });
});

describe('groupByArrivalTime', () => {
    const base: Omit<OwnerReservation, 'id' | 'reservationTime'> = {
        kind: 'TABLE',
        reservationDate: '2026-12-20',
        partySize: 2,
        status: 'REQUESTED',
        shortCode: 'ABCD2345',
        contactName: 'Ana',
        contactPhone: '+5493442123456',
        note: null,
        decisionNote: null,
        noShowCount: 0
    };

    it('groups by HH:MM, earliest first, and trims a stored HH:MM:SS', () => {
        // Arrange
        const items: OwnerReservation[] = [
            { ...base, id: 'a', reservationTime: '22:00:00' },
            { ...base, id: 'b', reservationTime: '21:00' },
            { ...base, id: 'c', reservationTime: '22:00' }
        ];

        // Act
        const groups = groupByArrivalTime({ items });

        // Assert
        expect(groups.map((group) => group.time)).toEqual(['21:00', '22:00']);
        expect(groups[1]?.items.map((item) => item.id)).toEqual(['a', 'c']);
    });

    it('returns no groups for an empty day', () => {
        expect(groupByArrivalTime({ items: [] })).toEqual([]);
    });
});

describe('readReservationReason', () => {
    it('reads the top-level reason', () => {
        expect(readReservationReason({ error: { reason: 'NO_AVAILABILITY' } })).toBe(
            'NO_AVAILABILITY'
        );
    });

    it('reads details.reason when the top level carries none', () => {
        expect(
            readReservationReason({ error: { details: { reason: 'INVALID_TRANSITION' } } })
        ).toBe('INVALID_TRANSITION');
    });

    it('ignores a reason that is not one of the published ones', () => {
        expect(readReservationReason({ error: { reason: 'SOMETHING_ELSE' } })).toBeNull();
        expect(readReservationReason({ error: null })).toBeNull();
    });

    it('recognises TOO_LATE_TO_CANCEL', () => {
        expect(isTooLateToCancel({ error: { details: { reason: 'TOO_LATE_TO_CANCEL' } } })).toBe(
            true
        );
        expect(isTooLateToCancel({ error: { reason: 'NO_AVAILABILITY' } })).toBe(false);
    });
});

describe('shiftServiceDate', () => {
    it.each([
        ['2026-12-31', 1, '2027-01-01'],
        ['2027-01-01', -1, '2026-12-31'],
        ['2028-02-28', 1, '2028-02-29']
    ])('%s + %i day(s) is %s', (date, days, expected) => {
        expect(shiftServiceDate({ date, days })).toBe(expected);
    });
});
