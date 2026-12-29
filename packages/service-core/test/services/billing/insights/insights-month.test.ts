import { describe, expect, it } from 'vitest';
import { parseInsightsMonth } from '../../../../src/services/billing/insights/insights-month.js';

describe('parseInsightsMonth, AC-F7a-1.4', () => {
    it('gives the Argentine month window around an instant', () => {
        const window = parseInsightsMonth({ now: new Date('2026-09-14T12:00:00.000Z') });

        expect(window.monthStart.toISOString()).toBe('2026-09-01T03:00:00.000Z');
        expect(window.nextMonthStart.toISOString()).toBe('2026-10-01T03:00:00.000Z');
        expect(window.monthLabel).toBe('2026-09-01');
    });

    it('puts a payment credited at 01:30 UTC of day 1 inside the month that ends', () => {
        // 31 a las 22:30 de Buenos Aires es 01:30 UTC del 1 del mes siguiente.
        const creditedAt = new Date('2027-01-01T01:30:00.000Z');
        const december = parseInsightsMonth({
            month: '2026-12',
            now: new Date('2026-12-20T12:00:00.000Z')
        });
        const january = parseInsightsMonth({
            month: '2027-01',
            now: new Date('2026-12-20T12:00:00.000Z')
        });

        expect(december.monthStart.getTime() <= creditedAt.getTime()).toBe(true);
        expect(creditedAt.getTime() < december.nextMonthStart.getTime()).toBe(true);
        expect(creditedAt.getTime() >= january.monthStart.getTime()).toBe(false);
    });

    it('crosses the year from December to January', () => {
        const window = parseInsightsMonth({
            month: '2026-12',
            now: new Date('2026-12-20T12:00:00.000Z')
        });

        expect(window.monthStart.toISOString()).toBe('2026-12-01T03:00:00.000Z');
        expect(window.nextMonthStart.toISOString()).toBe('2027-01-01T03:00:00.000Z');
    });

    it('asks for the same window as the month of now when no month is given', () => {
        const fromNow = parseInsightsMonth({ now: new Date('2026-12-30T22:30:00.000Z') });
        const byName = parseInsightsMonth({
            month: '2026-12',
            now: new Date('2026-12-20T12:00:00.000Z')
        });

        expect(fromNow.monthStart.getTime()).toBe(byName.monthStart.getTime());
        expect(fromNow.nextMonthStart.getTime()).toBe(byName.nextMonthStart.getTime());
    });

    it.each([
        '2026-13',
        '2026-00',
        '2026-1',
        '2026-01-01',
        'septiembre',
        ''
    ])('rejects the month "%s"', (month) => {
        expect(() => parseInsightsMonth({ month, now: new Date() })).toThrow();
    });
});
