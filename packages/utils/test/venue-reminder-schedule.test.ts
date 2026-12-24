import { describe, expect, it } from 'vitest';
import {
    canReminderStillBeSent,
    classifyOccurrenceReminder,
    classifyReminder,
    computeReminderSendAt,
    computeReminderTimes
} from '../src/venue-reminder-schedule';

const at = (iso: string) => new Date(iso);
const HOUR = 3_600_000;

describe('computeReminderSendAt (AC-13)', () => {
    it.each([
        ['14:59', '2026-12-21', '2026-12-20T21:00:00Z'], // D-1 18:00 local
        ['15:00', '2026-12-21', '2026-12-21T15:00:00Z'], // D 12:00 local
        ['23:00', '2026-12-21', '2026-12-21T15:00:00Z'],
        ['10:00', '2026-12-21', '2026-12-20T21:00:00Z'],
        ['00:00', '2026-12-21', '2026-12-20T21:00:00Z'],
        ['10:00:00', '2026-01-01', '2025-12-31T21:00:00Z']
    ])('start %s on %s sends at %s', (startTime, occurrenceDate, expected) => {
        expect(computeReminderSendAt({ occurrenceDate, startTime })).toEqual(at(expected));
    });

    it('rolls the previous day across a month/year boundary', () => {
        expect(computeReminderSendAt({ occurrenceDate: '2026-03-01', startTime: '09:00' })).toEqual(
            at('2026-02-28T21:00:00Z')
        );
    });
});

describe('classifyReminder', () => {
    const startsAt = at('2026-12-21T02:00:00Z'); // 23:00 local on the 20th
    const sendAt = at('2026-12-20T15:00:00Z'); // 12:00 local
    const subscribedAt = at('2026-12-10T00:00:00Z');
    const classify = (now: Date, sub = subscribedAt) =>
        classifyReminder({ sendAt, startsAt, now, subscribedAt: sub });

    it('waits before sendAt', () => {
        expect(classify(new Date(sendAt.getTime() - 1))).toBe('wait');
    });

    it('sends exactly at sendAt', () => {
        expect(classify(sendAt)).toBe('send');
    });

    it('sends exactly at startsAt - 2h', () => {
        expect(classify(new Date(startsAt.getTime() - 2 * HOUR))).toBe('send');
    });

    it('discards 1 ms after startsAt - 2h', () => {
        expect(classify(new Date(startsAt.getTime() - 2 * HOUR + 1))).toBe('discard');
    });

    it('discards after the event started', () => {
        expect(classify(new Date(startsAt.getTime() + HOUR))).toBe('discard');
    });

    it('discards a subscription created after sendAt', () => {
        const sub = new Date(sendAt.getTime() + 1);
        expect(classify(new Date(sendAt.getTime() + HOUR), sub)).toBe('discard');
    });

    it('sends for a subscription created exactly at sendAt', () => {
        expect(classify(new Date(sendAt.getTime() + HOUR), sendAt)).toBe('send');
    });

    it('discards (does not wait) when the lead time is already gone before sendAt', () => {
        const late = at('2026-12-20T10:00:00Z');
        expect(
            classifyReminder({
                sendAt: late,
                startsAt: at('2026-12-20T11:00:00Z'),
                now: at('2026-12-20T09:30:00Z'),
                subscribedAt
            })
        ).toBe('discard');
    });
});

describe('computeReminderTimes', () => {
    it('handles a Sunday midnight-edge start (00:30 Sunday sends Saturday 18:00)', () => {
        // 2026-12-20 is Sunday
        const { sendAt, startsAt } = computeReminderTimes({
            occurrenceDate: '2026-12-20',
            startTime: '00:30'
        });
        expect(sendAt).toEqual(at('2026-12-19T21:00:00Z'));
        expect(startsAt).toEqual(at('2026-12-20T03:30:00Z'));
    });
});

describe('canReminderStillBeSent (HOS-3207)', () => {
    // Event on 2026-12-22 at 13:00 local: its reminder left on 2026-12-21 at 18:00 local (21:00Z).
    const once = {
        recurrence: 'once',
        date: '2026-12-22',
        weekday: null,
        startTime: '13:00',
        notificationsEntitled: true
    } as const;
    const SEND_AT = at('2026-12-21T21:00:00Z');

    it('regression: refuses an event today at 13:00 asked after yesterday 18:00 (the cron discards it)', () => {
        const now = at('2026-12-22T13:00:00Z'); // 10:00 local the day of the event
        const result = canReminderStillBeSent({ ...once, now });
        const { sendAt, startsAt } = computeReminderTimes({
            occurrenceDate: '2026-12-22',
            startTime: '13:00'
        });
        expect(result).toEqual({ sendable: false, reason: 'TOO_LATE' });
        // The job's own rule reaches the same verdict for that subscription.
        expect(classifyReminder({ sendAt, startsAt, now, subscribedAt: now })).toBe('discard');
    });

    it('accepts exactly at the send instant', () => {
        expect(canReminderStillBeSent({ ...once, now: SEND_AT })).toEqual({
            sendable: true,
            occurrenceDate: '2026-12-22'
        });
    });

    it('refuses 1 ms after the send instant', () => {
        expect(canReminderStillBeSent({ ...once, now: new Date(SEND_AT.getTime() + 1) })).toEqual({
            sendable: false,
            reason: 'TOO_LATE'
        });
    });

    it('accepts well before the send instant', () => {
        expect(canReminderStillBeSent({ ...once, now: at('2026-12-15T12:00:00Z') }).sendable).toBe(
            true
        );
    });

    it('an existing subscription stays sendable after the send instant until 2 h before the start', () => {
        const subscribedAt = at('2026-12-15T12:00:00Z');
        const starts = at('2026-12-22T16:00:00Z');
        const edge = new Date(starts.getTime() - 2 * HOUR);
        expect(canReminderStillBeSent({ ...once, now: edge, subscribedAt }).sendable).toBe(true);
        expect(
            canReminderStillBeSent({ ...once, now: new Date(edge.getTime() + 1), subscribedAt })
                .sendable
        ).toBe(false);
    });

    it('refuses without the notices entitlement, even when the time is fine', () => {
        expect(
            canReminderStillBeSent({
                ...once,
                now: at('2026-12-15T12:00:00Z'),
                notificationsEntitled: false
            })
        ).toEqual({ sendable: false, reason: 'NOTIFICATIONS_NOT_AVAILABLE' });
    });

    it('refuses a one-off event that already happened', () => {
        expect(canReminderStillBeSent({ ...once, now: at('2026-12-23T12:00:00Z') })).toEqual({
            sendable: false,
            reason: 'TOO_LATE'
        });
    });

    it('judges the NEXT occurrence of a weekly event', () => {
        // Tuesday 13:00 weekly; asked Tuesday 14:00 local, the next one is a week away.
        const result = canReminderStillBeSent({
            recurrence: 'weekly',
            date: null,
            weekday: 2,
            startTime: '13:00',
            now: at('2026-12-22T17:00:00Z'),
            notificationsEntitled: true
        });
        expect(result).toEqual({ sendable: true, occurrenceDate: '2026-12-29' });
    });
});

describe('classifyOccurrenceReminder', () => {
    // Event on 2026-12-22 at 13:00 local: send instant 2026-12-21T21:00:00Z.
    const base = { date: '2026-12-22', startTime: '13:00' };
    const long = at('2026-12-01T00:00:00Z');

    it('waits before the send instant', () => {
        expect(
            classifyOccurrenceReminder({
                ...base,
                now: at('2026-12-21T20:59:59Z'),
                subscribedAt: long
            })
        ).toBe('wait');
    });

    it('sends from the send instant to 2 h before the start', () => {
        expect(
            classifyOccurrenceReminder({
                ...base,
                now: at('2026-12-21T21:00:00Z'),
                subscribedAt: long
            })
        ).toBe('send');
        expect(
            classifyOccurrenceReminder({
                ...base,
                now: at('2026-12-22T14:00:00Z'),
                subscribedAt: long
            })
        ).toBe('send');
    });

    it('discards inside the lead and for a subscription made after the send instant', () => {
        expect(
            classifyOccurrenceReminder({
                ...base,
                now: at('2026-12-22T14:00:01Z'),
                subscribedAt: long
            })
        ).toBe('discard');
        expect(
            classifyOccurrenceReminder({
                ...base,
                now: at('2026-12-22T10:00:00Z'),
                subscribedAt: at('2026-12-22T09:00:00Z')
            })
        ).toBe('discard');
    });
});

describe('canReminderStillBeSent: weekly rollover (HOS-3207)', () => {
    // Thursdays 13:00 local. 2026-12-24 is a Thursday; its reminder leaves 2026-12-23 18:00 (21:00Z).
    const weekly = {
        recurrence: 'weekly',
        date: null,
        weekday: 4,
        startTime: '13:00',
        notificationsEntitled: true
    } as const;

    it.each([
        ['past the send instant', '2026-12-24T12:00:00Z'],
        ['under 2 h to the start', '2026-12-24T15:00:00Z'],
        ['already started', '2026-12-24T17:00:00Z']
    ])('%s: takes the following week', (_label, now) => {
        expect(canReminderStillBeSent({ ...weekly, now: at(now) })).toEqual({
            sendable: true,
            occurrenceDate: '2026-12-31'
        });
    });

    it('keeps this week while the reminder can still be sent', () => {
        expect(canReminderStillBeSent({ ...weekly, now: at('2026-12-23T20:00:00Z') })).toEqual({
            sendable: true,
            occurrenceDate: '2026-12-24'
        });
    });

    it('judges the targeted date of an existing subscription, not the next occurrence', () => {
        expect(
            canReminderStillBeSent({
                ...weekly,
                occurrenceDate: '2026-12-31',
                now: at('2026-12-24T12:00:00Z'),
                subscribedAt: at('2026-12-01T12:00:00Z')
            })
        ).toEqual({ sendable: true, occurrenceDate: '2026-12-31' });
    });

    it.each([
        ['the next occurrence is suspended', '2026-12-21T12:00:00Z', '2026-12-24', '2026-12-31'],
        [
            'the week after a too-late one is suspended',
            '2026-12-24T12:00:00Z',
            '2026-12-31',
            '2027-01-07'
        ]
    ])('%s: skips the suspended date', (_label, now, suspendedForDate, occurrenceDate) => {
        expect(canReminderStillBeSent({ ...weekly, suspendedForDate, now: at(now) })).toEqual({
            sendable: true,
            occurrenceDate
        });
    });

    it('a one-off whose only date is suspended is TOO_LATE', () => {
        expect(
            canReminderStillBeSent({
                ...weekly,
                recurrence: 'once',
                date: '2026-12-24',
                weekday: null,
                suspendedForDate: '2026-12-24',
                now: at('2026-12-01T12:00:00Z')
            })
        ).toEqual({ sendable: false, reason: 'TOO_LATE' });
    });

    it('a one-off event never rolls', () => {
        expect(
            canReminderStillBeSent({
                ...weekly,
                recurrence: 'once',
                date: '2026-12-24',
                weekday: null,
                now: at('2026-12-24T12:00:00Z')
            })
        ).toEqual({ sendable: false, reason: 'TOO_LATE' });
    });
});
