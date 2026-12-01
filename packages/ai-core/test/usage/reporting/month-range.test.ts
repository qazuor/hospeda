/**
 * Unit tests for `getQuotaMonthRange` and `getQuotaMonthRangeForYearMonth`
 * (HOS-2674 D-2): the Argentina calendar month, independent of the process
 * time zone (AC-1.1 to AC-1.4, AC-1.6, AC-T-1, AC-T-2).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
    getQuotaMonthRange,
    getQuotaMonthRangeForYearMonth
} from '../../../src/usage/reporting/month-range.js';

const iso = (range: { monthStart: Date; monthEnd: Date }) => ({
    start: range.monthStart.toISOString(),
    end: range.monthEnd.toISOString()
});

const originalTz = process.env.TZ;

afterEach(() => {
    if (originalTz === undefined) {
        Reflect.deleteProperty(process.env, 'TZ');
    } else {
        process.env.TZ = originalTz;
    }
});

describe.each([
    'UTC',
    'America/Argentina/Buenos_Aires',
    'America/Los_Angeles'
])('getQuotaMonthRange with process TZ=%s', (tz) => {
    const run = (now: string) => {
        process.env.TZ = tz;
        return iso(getQuotaMonthRange({ now: new Date(now) }));
    };

    it('AC-T-1: 2026-11-30T23:30-03:00 belongs to November', () => {
        expect(run('2026-12-01T02:30:00.000Z')).toEqual({
            start: '2026-11-01T03:00:00.000Z',
            end: '2026-12-01T03:00:00.000Z'
        });
    });

    it('AC-T-2: 2026-12-01T00:30-03:00 belongs to December', () => {
        expect(run('2026-12-01T03:30:00.000Z')).toEqual({
            start: '2026-12-01T03:00:00.000Z',
            end: '2027-01-01T03:00:00.000Z'
        });
    });

    it('treats the exact boundary 2026-12-01T03:00:00.000Z as December (half-open)', () => {
        expect(run('2026-12-01T03:00:00.000Z').start).toBe('2026-12-01T03:00:00.000Z');
    });

    it('treats 2026-12-01T02:59:59.999Z as November', () => {
        expect(run('2026-12-01T02:59:59.999Z').end).toBe('2026-12-01T03:00:00.000Z');
    });

    it('AC-1.4: year rollover at 2026-12-31T22:00-03:00', () => {
        expect(run('2027-01-01T01:00:00.000Z')).toEqual({
            start: '2026-12-01T03:00:00.000Z',
            end: '2027-01-01T03:00:00.000Z'
        });
    });

    it('keeps 2028-02-29T23:59-03:00 in February (leap year)', () => {
        expect(run('2028-03-01T02:59:00.000Z')).toEqual({
            start: '2028-02-01T03:00:00.000Z',
            end: '2028-03-01T03:00:00.000Z'
        });
    });
});

describe('getQuotaMonthRangeForYearMonth', () => {
    it('maps year+month to the Argentina window', () => {
        expect(iso(getQuotaMonthRangeForYearMonth({ year: 2026, month: 6 }))).toEqual({
            start: '2026-06-01T03:00:00.000Z',
            end: '2026-07-01T03:00:00.000Z'
        });
    });

    it('rolls December over to January of the next year', () => {
        expect(iso(getQuotaMonthRangeForYearMonth({ year: 2026, month: 12 })).end).toBe(
            '2027-01-01T03:00:00.000Z'
        );
    });

    it.each([
        { year: 2026, month: 0 },
        { year: 2026, month: 13 },
        { year: 2026.5, month: 6 },
        { year: 0, month: 6 }
    ])('throws RangeError for %o', (input) => {
        expect(() => getQuotaMonthRangeForYearMonth(input)).toThrow(RangeError);
    });
});
