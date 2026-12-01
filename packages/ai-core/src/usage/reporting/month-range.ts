/**
 * Argentina calendar-month boundary helpers for AI quotas and usage reports.
 *
 * Decision (owner, HOS-2674 D-2 / D-2b, 2026-11-28): the "month" of EVERY AI
 * monthly window is the calendar month in `MARKET_TIMEZONE`
 * (`America/Argentina/Buenos_Aires`, fixed UTC-3, no DST). It resets on the
 * 1st at 00:00 local time (03:00Z). This applies to the per-user quota count,
 * the operator cost ceiling and the admin usage reports, so that all AI
 * numbers share one definition of "this month".
 *
 * It supersedes the calendar-month UTC decision of 2026-06-04 (SPEC-173
 * T-018) for AI quotas and usage reporting. It is NOT the billing-cycle
 * anniversary.
 *
 * The window is built by `getLocalMonthWindow` from `@repo/utils` (integer
 * arithmetic on a localised date, independent of the process time zone).
 *
 * This module never calls `Date.now()` / `new Date()` without arguments: the
 * caller supplies the reference instant, which keeps it pure and testable.
 *
 * @module ai-core/usage/reporting/month-range
 */

import { getLocalMonthWindow } from '@repo/utils';

// ---------------------------------------------------------------------------
// QuotaMonthRange
// ---------------------------------------------------------------------------

/**
 * Half-open Argentina calendar-month boundary pair.
 *
 * `monthStart` is included (`gte`), `monthEnd` is excluded (`lt`).
 */
export interface QuotaMonthRange {
    /** First instant of the Argentina calendar month (inclusive), as a UTC instant. */
    readonly monthStart: Date;
    /** First instant of the NEXT Argentina calendar month (exclusive): when every AI quota renews. */
    readonly monthEnd: Date;
}

/**
 * Input for {@link getQuotaMonthRange}.
 */
export interface GetQuotaMonthRangeInput {
    /** The reference instant that selects the month. */
    readonly now: Date;
}

/**
 * Input for {@link getQuotaMonthRangeForYearMonth}.
 */
export interface GetQuotaMonthRangeForYearMonthInput {
    /** The 4-digit Argentina calendar year (e.g. `2026`). */
    readonly year: number;
    /** The 1-based Argentina calendar month (1 = January ... 12 = December). */
    readonly month: number;
}

// ---------------------------------------------------------------------------
// getQuotaMonthRange
// ---------------------------------------------------------------------------

/**
 * Returns the half-open Argentina calendar-month window `[monthStart, monthEnd)`
 * that contains `now`.
 *
 * @param input - {@link GetQuotaMonthRangeInput}
 * @returns {@link QuotaMonthRange}
 *
 * @example
 * ```ts
 * getQuotaMonthRange({ now: new Date('2026-12-01T02:30:00.000Z') })
 * // { monthStart: 2026-11-01T03:00:00.000Z, monthEnd: 2026-12-01T03:00:00.000Z }
 * ```
 */
export function getQuotaMonthRange(input: GetQuotaMonthRangeInput): QuotaMonthRange {
    const { monthStart, nextMonthStart } = getLocalMonthWindow({ instant: input.now });
    return { monthStart, monthEnd: nextMonthStart };
}

// ---------------------------------------------------------------------------
// getQuotaMonthRangeForYearMonth
// ---------------------------------------------------------------------------

/**
 * Returns the Argentina calendar-month window for an explicit `year` and
 * `month`, for admin reports whose request carries those two numbers.
 *
 * The 15th at 12:00Z falls on the 15th local day in any zone, so it always
 * selects the intended month regardless of the UTC offset.
 *
 * @param input - {@link GetQuotaMonthRangeForYearMonthInput}
 * @returns {@link QuotaMonthRange}
 *
 * @throws {RangeError} When `year` is not a positive integer or `month` is
 *   outside `[1, 12]`.
 */
export function getQuotaMonthRangeForYearMonth(
    input: GetQuotaMonthRangeForYearMonthInput
): QuotaMonthRange {
    const { year, month } = input;

    if (!Number.isInteger(year) || year <= 0) {
        throw new RangeError(`year must be a positive integer, got ${year}`);
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
        throw new RangeError(`month must be an integer in [1, 12], got ${month}`);
    }

    return getQuotaMonthRange({ now: new Date(Date.UTC(year, month - 1, 15, 12, 0, 0, 0)) });
}
