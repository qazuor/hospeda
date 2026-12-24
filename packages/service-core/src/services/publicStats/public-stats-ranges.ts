/**
 * @file public-stats-ranges.ts
 * @description Pure calendar math of the preset ranges of the public sales stats
 * snapshot (HOS-3217 §6.3). Every window is expressed in market days relative to
 * `snapshotDate`, the last FULL market day, so a snapshot written in the small
 * hours never contains a half-empty "today".
 *
 * The arithmetic is integer math on `YYYY-MM-DD` strings through `Date.UTC`
 * (never the process zone): the same dates feed Umami and the DB reads.
 */

import {
    PUBLIC_STATS_RANGES,
    type PublicStatsRange,
    type PublicStatsRangeWindow
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';

/** Bucket size of the series of each range (HOS-3217 §6.3). */
export const PUBLIC_STATS_RANGE_GRANULARITY: Readonly<
    Record<PublicStatsRange, 'hour' | 'day' | 'month'>
> = {
    yesterday: 'hour',
    last7d: 'day',
    last30d: 'day',
    thisMonth: 'day',
    lastMonth: 'day',
    last12m: 'month',
    thisYear: 'month'
};

const pad = (n: number): string => String(n).padStart(2, '0');

function parse({ date }: { readonly date: string }): { y: number; m: number; d: number } {
    return {
        y: Number(date.slice(0, 4)),
        m: Number(date.slice(5, 7)),
        d: Number(date.slice(8, 10))
    };
}

function format({
    y,
    m,
    d
}: {
    readonly y: number;
    readonly m: number;
    readonly d: number;
}): string {
    return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
}

/**
 * Adds days to a market date.
 *
 * @param input.date - `YYYY-MM-DD`
 * @param input.days - Days to add, may be negative
 */
export function addDays({ date, days }: { readonly date: string; readonly days: number }): string {
    const { y, m, d } = parse({ date });
    const moved = new Date(Date.UTC(y, m - 1, d + days));
    return format({
        y: moved.getUTCFullYear(),
        m: moved.getUTCMonth() + 1,
        d: moved.getUTCDate()
    });
}

/** Last day of a calendar month. */
function lastDayOfMonth({ y, m }: { readonly y: number; readonly m: number }): number {
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Same calendar day one year earlier; 29 February clamps to 28 February.
 */
function oneYearBefore({ date }: { readonly date: string }): string {
    const { y, m, d } = parse({ date });
    return format({ y: y - 1, m, d: Math.min(d, lastDayOfMonth({ y: y - 1, m })) });
}

/** Result of {@link resolvePublicStatsRanges}. */
export interface ResolvedPublicStatsRanges {
    /** Last full market day: the day before the run. */
    readonly snapshotDate: string;
    /** The seven windows, in `PUBLIC_STATS_RANGES` order. */
    readonly ranges: readonly PublicStatsRangeWindow[];
}

/**
 * Resolves the seven preset windows for a run.
 *
 * - `yesterday`: `snapshotDate`.
 * - `last7d` / `last30d`: the N days ending at `snapshotDate`.
 * - `thisMonth`: day 1 of the month of `snapshotDate` to `snapshotDate`.
 * - `lastMonth`: the whole calendar month before that of `snapshotDate`.
 * - `last12m`: the same calendar day one year earlier plus one day, to `snapshotDate`.
 * - `thisYear`: 1 January of the year of `snapshotDate` to `snapshotDate`.
 *
 * Running on the 1st of a month makes `snapshotDate` the last day of the
 * previous month, so `thisMonth` is that month and `lastMonth` the one before:
 * they never coincide and no window is empty (AC-22).
 *
 * @param input.now - The instant of the run
 * @returns The snapshot date and the seven windows
 */
export function resolvePublicStatsRanges({
    now
}: {
    readonly now: Date;
}): ResolvedPublicStatsRanges {
    const today = getLocalDateString({ instant: now });
    const snapshotDate = addDays({ date: today, days: -1 });
    const { y, m } = parse({ date: snapshotDate });
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;

    const windows: Record<PublicStatsRange, { from: string; to: string }> = {
        yesterday: { from: snapshotDate, to: snapshotDate },
        last7d: { from: addDays({ date: snapshotDate, days: -6 }), to: snapshotDate },
        last30d: { from: addDays({ date: snapshotDate, days: -29 }), to: snapshotDate },
        thisMonth: { from: format({ y, m, d: 1 }), to: snapshotDate },
        lastMonth: {
            from: format({ y: prevY, m: prevM, d: 1 }),
            to: format({ y: prevY, m: prevM, d: lastDayOfMonth({ y: prevY, m: prevM }) })
        },
        last12m: {
            from: addDays({ date: oneYearBefore({ date: snapshotDate }), days: 1 }),
            to: snapshotDate
        },
        thisYear: { from: format({ y, m: 1, d: 1 }), to: snapshotDate }
    };

    return {
        snapshotDate,
        ranges: PUBLIC_STATS_RANGES.map((key) => ({ key, ...windows[key] }))
    };
}

/**
 * Number of calendar days a window covers (inclusive).
 *
 * @param input.from - First day
 * @param input.to - Last day
 */
export function countWindowDays({
    from,
    to
}: {
    readonly from: string;
    readonly to: string;
}): number {
    const a = parse({ date: from });
    const b = parse({ date: to });
    return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000) + 1;
}
