/**
 * Pure helpers of the monthly follower-notice cap (HOS-2268, HOS-2281 decision 48).
 *
 * The plan limit `max_venue_event_notifications_per_month` bounds how many
 * events an OWNER may announce to followers per calendar month (Argentina time).
 * Pro holds 4; Premium holds {@link UNLIMITED_NOTICE_LIMIT}.
 *
 * Nothing here reads the database: the counting itself lives in
 * `follower-notice-count.ts` so the UNIT of the cap sits in one place.
 *
 * @module utils/venue-notifications/notice-cap
 */
import { marketCalendarDay, marketMidnight } from '@repo/verticals';

/** The catalog value that means "no limit" (`2147483647`). */
export const UNLIMITED_NOTICE_LIMIT = 2147483647;

/** The market calendar month containing an instant, as UTC instants. */
export interface MarketMonthBounds {
    /** First instant of the month (inclusive). */
    readonly start: Date;
    /** First instant of the next month (exclusive). */
    readonly end: Date;
}

/**
 * Bounds of the Argentina calendar month that contains `now`.
 *
 * @param input.now - Reference instant.
 * @returns `[start, end)` as UTC instants.
 */
export function marketMonthBounds(input: { readonly now: Date }): MarketMonthBounds {
    const { year, month } = marketCalendarDay(input.now);
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    return {
        start: marketMidnight({ year, month, day: 1 }),
        end: marketMidnight({ year: nextYear, month: nextMonth, day: 1 })
    };
}

/**
 * How many further notices an owner may announce this month.
 *
 * @param input.limit - The plan limit; {@link UNLIMITED_NOTICE_LIMIT} or above means unlimited.
 * @param input.used - Notices already counted this month.
 * @returns `Infinity` when unlimited, else `limit - used` floored at 0.
 */
export function remainingNotices(input: { readonly limit: number; readonly used: number }): number {
    if (input.limit >= UNLIMITED_NOTICE_LIMIT) return Number.POSITIVE_INFINITY;
    return input.used < input.limit ? input.limit - input.used : 0;
}

/**
 * Keeps the first `remaining` items, in the given order (callers pass the
 * oldest events first).
 *
 * @param input.items - Items in priority order.
 * @param input.remaining - Quota left, possibly `Infinity`.
 * @returns The items allowed by the quota.
 */
export function applyNoticeQuota<T>(input: {
    readonly items: readonly T[];
    readonly remaining: number;
}): readonly T[] {
    return input.items.filter((_, index) => index < input.remaining);
}
