import { VenueGuestEntryStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    admitOccurrenceDate,
    canGuestCancel,
    closedReason,
    closesAtIso,
    fitsCapacity,
    nextEntryStatus,
    type VenueGuestEntryAction
} from '../../../src/services/venue-guest-list/venue-guest-list.transitions';

const S = VenueGuestEntryStatusEnum;

/** A Buenos Aires wall-clock moment as an instant (UTC-3, no DST). */
const ba = (date: string, time: string): Date => new Date(`${date}T${time}:00-03:00`);

describe('nextEntryStatus', () => {
    const table: ReadonlyArray<
        [VenueGuestEntryAction, VenueGuestEntryStatusEnum, VenueGuestEntryStatusEnum | null]
    > = [
        ['check_in', S.CONFIRMED, S.CHECKED_IN],
        ['check_in', S.CHECKED_IN, null],
        ['check_in', S.NO_SHOW, null],
        ['check_in', S.CANCELLED_BY_GUEST, null],
        ['check_in', S.CANCELLED_BY_VENUE, null],
        ['no_show', S.CONFIRMED, S.NO_SHOW],
        ['no_show', S.CHECKED_IN, S.NO_SHOW],
        ['no_show', S.NO_SHOW, null],
        ['no_show', S.CANCELLED_BY_GUEST, null],
        ['cancel', S.CONFIRMED, S.CANCELLED_BY_VENUE],
        ['cancel', S.CHECKED_IN, null],
        ['cancel', S.NO_SHOW, null],
        ['cancel', S.CANCELLED_BY_VENUE, null],
        ['guest_cancel', S.CONFIRMED, S.CANCELLED_BY_GUEST],
        ['guest_cancel', S.CHECKED_IN, null],
        ['guest_cancel', S.CANCELLED_BY_GUEST, null],
        ['guest_cancel', S.CANCELLED_BY_VENUE, null],
        ['guest_cancel', S.NO_SHOW, null]
    ];

    it.each(table)('%s from %s gives %s', (action, status, expected) => {
        // Arrange + Act
        const next = nextEntryStatus({ status, action });
        // Assert
        expect(next).toBe(expected);
    });
});

describe('closedReason (cap vs hour, whichever comes first)', () => {
    const base = {
        isListOpen: true,
        eventIsActive: true,
        date: '2099-03-06',
        startTime: '23:00',
        closesBeforeStartMinutes: 60
    };

    it('is open before the closing hour', () => {
        expect(closedReason({ ...base, now: ba('2099-03-06', '21:59') })).toBeNull();
    });

    it('closes by hour at start minus the offset, boundary inclusive', () => {
        expect(closedReason({ ...base, now: ba('2099-03-06', '22:00') })).toBe('HOUR');
        expect(closedReason({ ...base, now: ba('2099-03-06', '23:30') })).toBe('HOUR');
    });

    it('offset 0 closes at the start', () => {
        const input = { ...base, closesBeforeStartMinutes: 0 };
        expect(closedReason({ ...input, now: ba('2099-03-06', '22:59') })).toBeNull();
        expect(closedReason({ ...input, now: ba('2099-03-06', '23:00') })).toBe('HOUR');
    });

    it('a manually closed or inactive event is closed whatever the hour', () => {
        const early = ba('2099-03-01', '10:00');
        expect(closedReason({ ...base, isListOpen: false, now: early })).toBe('MANUAL');
        expect(closedReason({ ...base, eventIsActive: false, now: early })).toBe('INACTIVE');
    });

    it('a past date is closed', () => {
        expect(closedReason({ ...base, now: ba('2099-03-07', '10:00') })).toBe('HOUR');
    });
});

describe('canGuestCancel (2 h cutoff)', () => {
    const input = { date: '2099-03-06', startTime: '23:00' };

    it('allows exactly 2 h before and earlier', () => {
        expect(canGuestCancel({ ...input, now: ba('2099-03-06', '21:00') })).toBe(true);
        expect(canGuestCancel({ ...input, now: ba('2099-03-01', '12:00') })).toBe(true);
    });

    it('refuses inside the last 2 h and after the start', () => {
        expect(canGuestCancel({ ...input, now: ba('2099-03-06', '21:01') })).toBe(false);
        expect(canGuestCancel({ ...input, now: ba('2099-03-06', '23:30') })).toBe(false);
    });
});

describe('fitsCapacity (people, not entries)', () => {
    it('counts people', () => {
        expect(fitsCapacity({ activePeople: 7, partySize: 3, capacity: 10 })).toBe(true);
        expect(fitsCapacity({ activePeople: 8, partySize: 3, capacity: 10 })).toBe(false);
    });

    it('AC-4: 2 free places and a party of 3 does not fit', () => {
        expect(fitsCapacity({ activePeople: 98, partySize: 3, capacity: 100 })).toBe(false);
    });

    it('the unlimited sentinel always fits', () => {
        expect(fitsCapacity({ activePeople: 5_000_000, partySize: 11, capacity: 2147483647 })).toBe(
            true
        );
    });
});

describe('admitOccurrenceDate', () => {
    const once = {
        recurrence: 'once' as const,
        date: '2099-03-06',
        weekday: null,
        startTime: '23:00',
        isActive: true
    };
    // 2099-03-06 is a Friday (5).
    const weekly = { ...once, recurrence: 'weekly' as const, date: null, weekday: 5 };
    const now = ba('2099-03-01', '12:00'); // Sunday

    it('a once event admits only its own date', () => {
        expect(admitOccurrenceDate({ event: once, date: '2099-03-06', now })).toBe('OK');
        expect(admitOccurrenceDate({ event: once, date: '2099-03-13', now })).toBe(
            'NOT_AN_OCCURRENCE'
        );
    });

    it('a weekly event admits its weekday within the next 14 days', () => {
        expect(admitOccurrenceDate({ event: weekly, date: '2099-03-06', now })).toBe('OK');
        expect(admitOccurrenceDate({ event: weekly, date: '2099-03-13', now })).toBe('OK');
        expect(admitOccurrenceDate({ event: weekly, date: '2099-03-15', now })).toBe(
            'NOT_AN_OCCURRENCE'
        );
    });

    it('a weekly date beyond 14 days is out of window', () => {
        expect(admitOccurrenceDate({ event: weekly, date: '2099-03-20', now })).toBe(
            'OUT_OF_WINDOW'
        );
    });

    it('the 14th day itself is still inside', () => {
        const friday = ba('2099-02-27', '12:00'); // a Friday; +14 = 2099-03-13
        expect(admitOccurrenceDate({ event: weekly, date: '2099-03-13', now: friday })).toBe('OK');
    });
});

describe('closesAtIso', () => {
    it('is the start minus the offset, as an instant', () => {
        expect(
            closesAtIso({ date: '2099-03-06', startTime: '23:00', closesBeforeStartMinutes: 60 })
        ).toBe('2099-03-07T01:00:00.000Z');
    });
});
