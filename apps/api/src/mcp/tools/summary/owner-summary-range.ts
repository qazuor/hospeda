/**
 * @file owner-summary-range.ts
 * @description Resolves the period input of `get_owner_summary` (HOS-2371) to
 * the exact range the summary reads: Argentina calendar days, today included,
 * the same convention as `get_listing_stats`.
 *
 * Pure: it takes "now" and answers with the local days (for the views read and
 * the `range` block of the result) and the UTC instants (for the reviews read).
 * No I/O, so the calendar edge cases are unit-testable.
 */

import { ENTITY_VIEWS_RETENTION_DAYS, getOldestRetainedViewDate } from '@repo/service-core';
import { getLocalDateString, getUtcInstantForLocalMidnight, MARKET_TIMEZONE } from '@repo/utils';
import type { OwnerSummaryPeriod, OwnerSummaryRange } from './owner-summary-types';

/** The longest "last N days" the summary accepts. */
export const OWNER_SUMMARY_MAX_DAYS = 90;

/** The month presets. */
export const OWNER_SUMMARY_PRESETS = ['this_month', 'previous_month'] as const;

/** One of {@link OWNER_SUMMARY_PRESETS}. */
export type OwnerSummaryPreset = (typeof OWNER_SUMMARY_PRESETS)[number];

/** What the owner asked for; at most one field is set (the tool schema enforces it). */
export interface OwnerSummaryPeriodRequest {
    /** Legacy period: the last 7 or 30 days. */
    readonly period?: OwnerSummaryPeriod;
    /** The last N days, today included. */
    readonly days?: number;
    /** A calendar month. */
    readonly preset?: OwnerSummaryPreset;
}

/** A resolved range: the block the result shows, plus the instants the reads use. */
export interface ResolvedOwnerSummaryRange {
    /** The block the result carries. */
    readonly range: OwnerSummaryRange;
    /** UTC instant of local midnight of `range.from`. Inclusive. */
    readonly since: Date;
    /** UTC instant of local midnight of the day AFTER `range.to`. Exclusive. */
    readonly before: Date;
    /** The instant "now" the range was resolved at, for the retention check downstream. */
    readonly now: Date;
}

/** The range is not one the summary can read. */
export type OwnerSummaryRangeResult =
    | ({ readonly ok: true } & ResolvedOwnerSummaryRange)
    | { readonly ok: false; readonly message: string };

/** Adds `delta` calendar days to a `YYYY-MM-DD` date, by integer arithmetic anchored at UTC. */
function addDays(date: string, delta: number): string {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + delta))
        .toISOString()
        .slice(0, 10);
}

/** Whole days from `from` to `to`, both inclusive. */
function countDays(from: string, to: string): number {
    const ms = (date: string): number => {
        const [year, month, day] = date.split('-').map(Number);
        return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1);
    };
    return Math.round((ms(to) - ms(from)) / 86_400_000) + 1;
}

/**
 * Resolves the owner's request to a range.
 *
 * - no field: the last 30 days (label `30d`);
 * - `period`: the last 7 or 30 days, label `7d` / `30d`;
 * - `days`: the last N days (label `last_N_days`);
 * - `preset`: `this_month` is day 1 of the current month up to today,
 *   `previous_month` is the whole previous month.
 *
 * A range starting before the oldest day whose views are still kept is refused
 * with a message naming that day (AC-8): the data is gone, so no smaller number
 * and no zero is ever returned.
 *
 * @param args - The request and the instant "now"
 * @returns The resolved range, or the reason it cannot be read
 */
export function resolveOwnerSummaryRange({
    request,
    now
}: {
    readonly request: OwnerSummaryPeriodRequest;
    readonly now: Date;
}): OwnerSummaryRangeResult {
    const today = getLocalDateString({ instant: now });
    let from: string;
    let to = today;
    let label: OwnerSummaryRange['label'];

    if (request.preset === 'this_month') {
        from = `${today.slice(0, 7)}-01`;
        label = 'this_month';
    } else if (request.preset === 'previous_month') {
        const lastOfPrevious = addDays(`${today.slice(0, 7)}-01`, -1);
        from = `${lastOfPrevious.slice(0, 7)}-01`;
        to = lastOfPrevious;
        label = 'previous_month';
    } else if (request.days === undefined) {
        const period = request.period ?? '30d';
        from = addDays(today, period === '7d' ? -6 : -29);
        label = period;
    } else {
        from = addDays(today, -(request.days - 1));
        label = 'last_N_days';
    }

    const oldest = getOldestRetainedViewDate({ retentionDays: ENTITY_VIEWS_RETENTION_DAYS, now });
    if (from < oldest) {
        return {
            ok: false,
            message: `Views are only kept for ${ENTITY_VIEWS_RETENTION_DAYS} days: the oldest day available is ${oldest}, but the range starts on ${from}.`
        };
    }
    return {
        ok: true,
        range: {
            from,
            to,
            days: countDays(from, to),
            label,
            timezone: MARKET_TIMEZONE,
            coversToday: to === today
        },
        since: getUtcInstantForLocalMidnight({ date: from }),
        before: getUtcInstantForLocalMidnight({ date: addDays(to, 1) }),
        now
    };
}
