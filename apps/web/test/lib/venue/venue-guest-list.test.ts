/**
 * @file venue-guest-list.test.ts
 * @description Pure helpers of the venue guest list web surfaces (HOS-2274): the
 * occurrence-date window, the register-failure classifier and the entry-action
 * table.
 */

import { VenueGuestEntryStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    addDaysToIsoDate,
    availableEntryActions,
    classifyRegisterFailure,
    upcomingGuestListDates
} from '../../../src/lib/venue/venue-guest-list';

describe('addDaysToIsoDate', () => {
    it('crosses month and year boundaries without a timezone shift', () => {
        // Arrange / Act / Assert
        expect(addDaysToIsoDate({ date: '2026-12-30', days: 3 })).toBe('2027-01-02');
        expect(addDaysToIsoDate({ date: '2028-02-28', days: 1 })).toBe('2028-02-29');
        expect(addDaysToIsoDate({ date: '2026-03-01', days: -1 })).toBe('2026-02-28');
    });
});

describe('upcomingGuestListDates', () => {
    const today = '2026-12-19'; // a Saturday (weekday 6)

    it('offers a one-off event only while it is not past', () => {
        // Arrange
        const future = { recurrence: 'once', date: '2026-12-25', weekday: null } as const;
        const sameDay = { recurrence: 'once', date: today, weekday: null } as const;
        const past = { recurrence: 'once', date: '2026-12-18', weekday: null } as const;

        // Act / Assert
        expect(upcomingGuestListDates({ event: future, today })).toEqual(['2026-12-25']);
        expect(upcomingGuestListDates({ event: sameDay, today })).toEqual([today]);
        expect(upcomingGuestListDates({ event: past, today })).toEqual([]);
    });

    it('lists the weekly dates inside the window, today and day 14 included', () => {
        // Arrange
        const saturdays = { recurrence: 'weekly', date: null, weekday: 6 } as const;
        const sundays = { recurrence: 'weekly', date: null, weekday: 0 } as const;

        // Act / Assert
        expect(upcomingGuestListDates({ event: saturdays, today })).toEqual([
            '2026-12-19',
            '2026-12-26',
            '2027-01-02'
        ]);
        expect(upcomingGuestListDates({ event: sundays, today })).toEqual([
            '2026-12-20',
            '2026-12-27'
        ]);
    });

    it('never offers a date beyond today + 14 days', () => {
        // Arrange
        const fridays = { recurrence: 'weekly', date: null, weekday: 5 } as const;

        // Act
        const dates = upcomingGuestListDates({ event: fridays, today });

        // Assert
        expect(dates).toEqual(['2026-12-25', '2027-01-01']);
        expect(dates.every((date) => date <= '2027-01-02')).toBe(true);
    });

    it('returns nothing for a weekly event without a weekday', () => {
        expect(
            upcomingGuestListDates({
                event: { recurrence: 'weekly', date: null, weekday: null },
                today
            })
        ).toEqual([]);
    });
});

describe('classifyRegisterFailure', () => {
    it.each([
        [{ status: 409, message: 'x', reason: 'LIST_FULL' }, 'full'],
        [{ status: 409, message: 'x', reason: 'LIST_CLOSED' }, 'closed'],
        [{ status: 409, message: 'x', reason: 'ALREADY_REGISTERED' }, 'already-registered'],
        [{ status: 403, message: 'x', code: 'EMAIL_NOT_VERIFIED' }, 'email-not-verified'],
        [
            { status: 403, message: 'x', code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' },
            'email-not-verified'
        ],
        [{ status: 401, message: 'x', code: 'UNAUTHORIZED' }, 'sign-in'],
        [{ status: 429, message: 'x' }, 'rate-limited'],
        [{ status: 500, message: 'x', code: 'INTERNAL_ERROR' }, 'error']
    ] as const)('maps %j to %s', (error, expected) => {
        expect(classifyRegisterFailure({ error })).toBe(expected);
    });
});

describe('availableEntryActions', () => {
    it('mirrors the service transition table', () => {
        // Arrange / Act / Assert
        expect(availableEntryActions({ status: VenueGuestEntryStatusEnum.CONFIRMED })).toEqual([
            'check_in',
            'no_show',
            'cancel'
        ]);
        expect(availableEntryActions({ status: VenueGuestEntryStatusEnum.CHECKED_IN })).toEqual([
            'no_show'
        ]);
        for (const status of [
            VenueGuestEntryStatusEnum.NO_SHOW,
            VenueGuestEntryStatusEnum.CANCELLED_BY_GUEST,
            VenueGuestEntryStatusEnum.CANCELLED_BY_VENUE
        ]) {
            expect(availableEntryActions({ status })).toEqual([]);
        }
    });
});
