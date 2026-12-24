import type { PublicStatsRange, PublicStatsRangeWindow } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    addDays,
    countWindowDays,
    resolvePublicStatsRanges
} from '../../../src/services/publicStats/public-stats-ranges.js';

/** An instant at noon market time (UTC-3) on the given date. */
const at = (date: string): Date => new Date(`${date}T15:00:00.000Z`);

const byKey = (now: Date): Record<PublicStatsRange, PublicStatsRangeWindow> =>
    Object.fromEntries(resolvePublicStatsRanges({ now }).ranges.map((r) => [r.key, r])) as Record<
        PublicStatsRange,
        PublicStatsRangeWindow
    >;

describe('resolvePublicStatsRanges', () => {
    it('uses the previous market day as snapshotDate, in market time and not UTC', () => {
        // 01:00 UTC on the 24th is still the 23rd in Buenos Aires.
        const lateNight = new Date('2026-12-24T01:00:00.000Z');
        expect(resolvePublicStatsRanges({ now: lateNight }).snapshotDate).toBe('2026-12-22');
        expect(resolvePublicStatsRanges({ now: at('2026-12-24') }).snapshotDate).toBe('2026-12-23');
    });

    it('resolves the seven windows from a mid-month run', () => {
        const r = byKey(at('2026-12-24'));
        expect(r.yesterday).toMatchObject({ from: '2026-12-23', to: '2026-12-23' });
        expect(r.last7d).toMatchObject({ from: '2026-12-17', to: '2026-12-23' });
        expect(r.last30d).toMatchObject({ from: '2026-11-24', to: '2026-12-23' });
        expect(r.thisMonth).toMatchObject({ from: '2026-12-01', to: '2026-12-23' });
        expect(r.lastMonth).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
        expect(r.last12m).toMatchObject({ from: '2025-12-24', to: '2026-12-23' });
        expect(r.thisYear).toMatchObject({ from: '2026-01-01', to: '2026-12-23' });
    });

    it('keeps thisMonth and lastMonth apart on the 1st of a month (AC-22)', () => {
        const r = byKey(at('2026-12-01'));
        expect(r.thisMonth).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
        expect(r.lastMonth).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
        for (const w of Object.values(r)) {
            expect(countWindowDays({ from: w.from, to: w.to })).toBeGreaterThanOrEqual(1);
        }
    });

    it('rolls over the year: the 1st of January looks at December and last December', () => {
        const r = byKey(at('2027-01-01'));
        expect(r.thisMonth).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
        expect(r.lastMonth).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
        expect(r.thisYear).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
        expect(r.last12m).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
    });

    it('lastMonth in January is the previous December', () => {
        const r = byKey(at('2027-01-15'));
        expect(r.lastMonth).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    });

    it('handles 29 February: lastMonth of March and a leap snapshotDate', () => {
        const march = byKey(at('2028-03-10'));
        expect(march.lastMonth).toMatchObject({ from: '2028-02-01', to: '2028-02-29' });
        const leapDay = byKey(at('2028-03-01'));
        expect(leapDay.yesterday.to).toBe('2028-02-29');
        // One year before 29 Feb 2028 clamps to 28 Feb 2027, so the window starts on 1 Mar.
        expect(leapDay.last12m).toMatchObject({ from: '2027-03-01', to: '2028-02-29' });
        expect(countWindowDays(leapDay.last12m)).toBe(366);
    });

    it('a non-leap 12 months window spans exactly 365 days', () => {
        const r = byKey(at('2026-12-24'));
        expect(countWindowDays(r.last12m)).toBe(365);
        expect(countWindowDays(r.last30d)).toBe(30);
        expect(countWindowDays(r.last7d)).toBe(7);
    });

    it('returns the ranges in the public order', () => {
        expect(
            resolvePublicStatsRanges({ now: at('2026-12-24') }).ranges.map((r) => r.key)
        ).toEqual([
            'yesterday',
            'last7d',
            'last30d',
            'thisMonth',
            'lastMonth',
            'last12m',
            'thisYear'
        ]);
    });
});

describe('addDays', () => {
    it('crosses month and year boundaries both ways', () => {
        expect(addDays({ date: '2026-12-31', days: 1 })).toBe('2027-01-01');
        expect(addDays({ date: '2027-03-01', days: -1 })).toBe('2027-02-28');
        expect(addDays({ date: '2028-03-01', days: -1 })).toBe('2028-02-29');
    });
});
