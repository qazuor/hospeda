import { getLocalMonthWindow, type LocalMonthWindow } from '@repo/utils';
import { z } from 'zod';

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'invalid month');

/**
 * The month window behind every panel number (AC-F7a-1.4, HOS-3713).
 *
 * `month` is `YYYY-MM` in the Argentine market timezone; without one the window
 * is the local month of `now`. Always filter with the returned half-open bounds
 * `[monthStart, nextMonthStart)`, never `DATE_TRUNC` over the column: that
 * breaks indexes and depends on the session's zone.
 *
 * @param input - The requested month, if any, and the injected clock.
 * @returns The half-open month window in the market timezone.
 */
export function parseInsightsMonth(input: {
    readonly month?: string;
    readonly now: Date;
}): LocalMonthWindow {
    const month = input.month === undefined ? undefined : monthSchema.parse(input.month);
    return getLocalMonthWindow({ instant: month ? new Date(`${month}-01T12:00:00Z`) : input.now });
}
