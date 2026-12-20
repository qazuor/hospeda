import { describe, expect, it } from 'vitest';
import {
    applyNoticeQuota,
    marketMonthBounds,
    remainingNotices,
    UNLIMITED_NOTICE_LIMIT
} from '../../../src/utils/venue-notifications/notice-cap';

describe('remainingNotices', () => {
    it('allows limit - used further notices', () => {
        expect(remainingNotices({ limit: 4, used: 3 })).toBe(1);
    });

    it('allows none when the limit is reached', () => {
        expect(remainingNotices({ limit: 4, used: 4 })).toBe(0);
    });

    it('never goes negative when the owner is above the limit after a downgrade', () => {
        expect(remainingNotices({ limit: 4, used: 9 })).toBe(0);
    });

    it('treats 2147483647 as unlimited', () => {
        expect(remainingNotices({ limit: UNLIMITED_NOTICE_LIMIT, used: 500 })).toBe(
            Number.POSITIVE_INFINITY
        );
    });

    it('allows nothing when the limit is zero', () => {
        expect(remainingNotices({ limit: 0, used: 0 })).toBe(0);
    });
});

describe('applyNoticeQuota', () => {
    const items = ['oldest', 'middle', 'newest'] as const;

    it('keeps exactly `remaining` items, oldest first', () => {
        expect(applyNoticeQuota({ items, remaining: 1 })).toEqual(['oldest']);
        expect(applyNoticeQuota({ items, remaining: 2 })).toEqual(['oldest', 'middle']);
    });

    it('keeps nothing when no quota is left', () => {
        expect(applyNoticeQuota({ items, remaining: 0 })).toEqual([]);
    });

    it('keeps everything when unlimited', () => {
        expect(applyNoticeQuota({ items, remaining: Number.POSITIVE_INFINITY })).toEqual(items);
    });
});

describe('marketMonthBounds', () => {
    it('starts the month at Argentina midnight (UTC-3)', () => {
        const { start, end } = marketMonthBounds({ now: new Date('2026-12-20T15:00:00Z') });
        expect(start.toISOString()).toBe('2026-12-01T03:00:00.000Z');
        expect(end.toISOString()).toBe('2027-01-01T03:00:00.000Z');
    });

    it('keeps the last Argentina evening of a month inside that month', () => {
        // 2026-12-01T01:30Z is still 2026-11-30 22:30 in Argentina.
        const { start, end } = marketMonthBounds({ now: new Date('2026-12-01T01:30:00Z') });
        expect(start.toISOString()).toBe('2026-11-01T03:00:00.000Z');
        expect(end.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    });

    it('moves to the next month at Argentina midnight, not at UTC midnight', () => {
        const justAfter = marketMonthBounds({ now: new Date('2026-12-01T03:00:00Z') });
        expect(justAfter.start.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    });

    it('rolls the year over in December', () => {
        const { end } = marketMonthBounds({ now: new Date('2026-12-31T23:59:00Z') });
        expect(end.toISOString()).toBe('2027-01-01T03:00:00.000Z');
    });
});
