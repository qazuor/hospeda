/**
 * HOS-2371 — `resolveOwnerSummaryRange`: the owner's period request resolved to
 * Argentina calendar days, today included. Pure function, no mocks.
 *
 * @module test/mcp/tools/summary/owner-summary-range
 */

import { ENTITY_VIEWS_RETENTION_DAYS } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import {
    OWNER_SUMMARY_MAX_DAYS,
    type OwnerSummaryPeriodRequest,
    resolveOwnerSummaryRange
} from '../../../../src/mcp/tools/summary/owner-summary-range';

/** 12:00 in Argentina on the given local day. */
const noonOf = (date: string): Date => new Date(`${date}T15:00:00.000Z`);

function resolve(request: OwnerSummaryPeriodRequest, today: string) {
    const result = resolveOwnerSummaryRange({ request, now: noonOf(today) });
    if (!result.ok) {
        throw new Error(`refused: ${result.message}`);
    }
    return result;
}

describe('resolveOwnerSummaryRange', () => {
    it('defaults to the last 30 days, today included (AC-6)', () => {
        // Act
        const { range } = resolve({}, '2026-12-08');

        // Assert
        expect(range).toEqual({
            from: '2026-11-09',
            to: '2026-12-08',
            days: 30,
            label: '30d',
            timezone: 'America/Argentina/Buenos_Aires',
            coversToday: true
        });
    });

    it('keeps 7d as the label of the legacy period (AC-7)', () => {
        // Act
        const { range } = resolve({ period: '7d' }, '2026-12-08');

        // Assert
        expect(range).toMatchObject({ from: '2026-12-02', to: '2026-12-08', days: 7, label: '7d' });
    });

    it('resolves "last 15 days" to today and the 14 days before (AC-1)', () => {
        // Act
        const { range } = resolve({ days: 15 }, '2026-12-08');

        // Assert
        expect(range).toMatchObject({
            from: '2026-11-24',
            to: '2026-12-08',
            days: 15,
            label: 'last_N_days',
            coversToday: true
        });
    });

    it('accepts 1 day (today only) and the 90-day maximum', () => {
        // Act
        const one = resolve({ days: 1 }, '2026-12-08').range;
        const max = resolve({ days: OWNER_SUMMARY_MAX_DAYS }, '2026-12-08').range;

        // Assert
        expect(one).toMatchObject({ from: '2026-12-08', to: '2026-12-08', days: 1 });
        expect(max).toMatchObject({ from: '2026-09-10', to: '2026-12-08', days: 90 });
    });

    it('resolves previous_month to the whole of November on 8 December (AC-2)', () => {
        // Act
        const { range } = resolve({ preset: 'previous_month' }, '2026-12-08');

        // Assert
        expect(range).toMatchObject({
            from: '2026-11-01',
            to: '2026-11-30',
            days: 30,
            label: 'previous_month',
            coversToday: false
        });
    });

    it('resolves this_month to day 1 up to today (AC-3)', () => {
        // Act
        const { range } = resolve({ preset: 'this_month' }, '2026-12-08');

        // Assert
        expect(range).toMatchObject({
            from: '2026-12-01',
            to: '2026-12-08',
            days: 8,
            label: 'this_month',
            coversToday: true
        });
    });

    it('on the 1st, this_month is exactly one day', () => {
        // Act
        const { range } = resolve({ preset: 'this_month' }, '2026-12-01');

        // Assert
        expect(range).toMatchObject({ from: '2026-12-01', to: '2026-12-01', days: 1 });
    });

    it('crosses the year end: previous_month of January is December', () => {
        // Act
        const { range } = resolve({ preset: 'previous_month' }, '2027-01-15');

        // Assert
        expect(range).toMatchObject({ from: '2026-12-01', to: '2026-12-31', days: 31 });
    });

    it('handles February in a leap and a non-leap year', () => {
        // Act
        const leap = resolve({ preset: 'previous_month' }, '2028-03-10').range;
        const common = resolve({ preset: 'previous_month' }, '2027-03-10').range;

        // Assert
        expect(leap).toMatchObject({ from: '2028-02-01', to: '2028-02-29', days: 29 });
        expect(common).toMatchObject({ from: '2027-02-01', to: '2027-02-28', days: 28 });
    });

    it('uses the Argentina day, not the UTC one, near midnight', () => {
        // Arrange: 01:30 UTC on the 9th is still the 8th at 22:30 in Argentina.
        const now = new Date('2026-12-09T01:30:00.000Z');

        // Act
        const result = resolveOwnerSummaryRange({ request: { days: 1 }, now });

        // Assert
        expect(result).toMatchObject({ ok: true, range: { from: '2026-12-08', to: '2026-12-08' } });
    });

    it('hands the reads local-midnight bounds, the end being the next midnight, exclusive', () => {
        // Act
        const { since, before } = resolve({ preset: 'previous_month' }, '2026-12-08');

        // Assert
        expect(since).toEqual(new Date('2026-11-01T03:00:00.000Z'));
        expect(before).toEqual(new Date('2026-12-01T03:00:00.000Z'));
    });

    it('puts a review at 23:50 local of the last day in, and one at 00:10 local the next day out (AC-9)', () => {
        // Arrange: days: 15 ending today 2026-12-08, and previous_month ending 2026-11-30.
        const inRange = (r: { since: Date; before: Date }, instant: string): boolean =>
            r.since <= new Date(instant) && new Date(instant) < r.before;
        const lastDays = resolve({ days: 15 }, '2026-12-08');
        const lastMonth = resolve({ preset: 'previous_month' }, '2026-12-08');

        // Act / Assert
        expect(inRange(lastDays, '2026-12-09T02:50:00.000Z')).toBe(true);
        expect(inRange(lastDays, '2026-12-09T03:10:00.000Z')).toBe(false);
        expect(inRange(lastMonth, '2026-12-01T02:50:00.000Z')).toBe(true);
        expect(inRange(lastMonth, '2026-12-01T03:10:00.000Z')).toBe(false);
        expect(inRange(lastMonth, '2026-11-01T02:50:00.000Z')).toBe(false);
        expect(inRange(lastMonth, '2026-11-01T03:10:00.000Z')).toBe(true);
    });

    it('refuses a range that starts before the retention, naming the oldest day (AC-8)', () => {
        // Arrange: a 90-day range is fine today, but not once the retention is smaller than it.
        expect(ENTITY_VIEWS_RETENTION_DAYS).toBeGreaterThanOrEqual(OWNER_SUMMARY_MAX_DAYS);
        const request = { days: ENTITY_VIEWS_RETENTION_DAYS + 1 };

        // Act
        const result = resolveOwnerSummaryRange({ request, now: noonOf('2026-12-08') });

        // Assert
        expect(result).toEqual({
            ok: false,
            message: expect.stringContaining('2026-08-11')
        });
    });

    it('never refuses previous_month, which always falls inside the retention', () => {
        // Act
        const result = resolveOwnerSummaryRange({
            request: { preset: 'previous_month' },
            now: noonOf('2026-12-31')
        });

        // Assert
        expect(result.ok).toBe(true);
    });
});
