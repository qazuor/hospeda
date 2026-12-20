import { describe, expect, it } from 'vitest';
import {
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
