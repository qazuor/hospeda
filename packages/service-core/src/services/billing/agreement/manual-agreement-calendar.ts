import { getLocalDateString, getUtcInstantForLocalMidnight, MARKET_TIMEZONE } from '@repo/utils';
import { type BillingPeriodEndResult, billingPeriodEnd } from '../subscription/billing-period-end';

/**
 * The only source of a MANUAL agreement's dates (D29): pure, no I/O and no own
 * clock. Callers pass instants; every day is a calendar day of Argentina.
 * Month arithmetic runs on the integers of the `YYYY-MM-DD` string, never
 * `setMonth` and never a fixed offset.
 */

/** Day-of-month from which a first payment lands in the following cycle (D29). */
const INSTALLMENT_DAY_THRESHOLD = 15;

/** Payable days of every installment: the opening day plus ten calendar days (D29). */
const INSTALLMENT_PAYABLE_DAYS = 10;

/** The `YYYY-MM-DD` string of a calendar date built from integer year, month and day. */
function toLocalDateString(year: number, month: number, day: number): string {
    const anchor = new Date(Date.UTC(year, month - 1, day));
    return anchor.toISOString().slice(0, 10);
}

/**
 * 00:00 Argentina time of the 1st of month `M + cycleMonths + (day >= 15 ? 1 : 0)`,
 * where `M` and `day` are the Argentina month and day of `entryAt` (AC-12.43 to
 * AC-12.45, AC-12.49, AC-12.51).
 */
export function nextInstallmentAt(input: {
    readonly entryAt: Date;
    readonly cycleMonths: number;
}): Date {
    const date = getLocalDateString({ instant: input.entryAt, timeZone: MARKET_TIMEZONE });
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const day = Number(date.slice(8, 10));
    const totalMonths = month - 1 + input.cycleMonths + (day >= INSTALLMENT_DAY_THRESHOLD ? 1 : 0);
    const targetYear = year + Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1;
    return getUtcInstantForLocalMidnight({
        date: toLocalDateString(targetYear, targetMonth, 1),
        timeZone: MARKET_TIMEZONE
    });
}

/**
 * The last day an installment can be paid: the Argentina day before the exclusive end of its term
 * (AC-12.25), for the first installment and the later ones. It is the only date a customer reads.
 *
 * @param input.dueAt - Exclusive end: the offer's window, or the suspension of a later installment
 * @returns `YYYY-MM-DD`
 */
export function lastPayableDayBefore(input: { readonly dueAt: Date }): string {
    const dueDate = getLocalDateString({ instant: input.dueAt, timeZone: MARKET_TIMEZONE });
    return toLocalDateString(
        Number(dueDate.slice(0, 4)),
        Number(dueDate.slice(5, 7)),
        Number(dueDate.slice(8, 10)) - 1
    );
}

/**
 * The payable term of one installment (AC-12.47, AC-12.25): `suspendsAt` is the
 * start of the opening day plus ten calendar days, `lastPayableDay` the Argentina
 * day before it. Always ten payable days, whatever day it opens.
 */
export function installmentTerm(input: { readonly openedAt: Date }): {
    readonly suspendsAt: Date;
    readonly lastPayableDay: string;
} {
    const openedDate = getLocalDateString({ instant: input.openedAt, timeZone: MARKET_TIMEZONE });
    const suspendsDate = toLocalDateString(
        Number(openedDate.slice(0, 4)),
        Number(openedDate.slice(5, 7)),
        Number(openedDate.slice(8, 10)) + INSTALLMENT_PAYABLE_DAYS
    );
    const suspendsAt = getUtcInstantForLocalMidnight({
        date: suspendsDate,
        timeZone: MARKET_TIMEZONE
    });
    return { suspendsAt, lastPayableDay: lastPayableDayBefore({ dueAt: suspendsAt }) };
}

/** Resolve the end of a period for both methods; MANUAL uses the calendar (D29). */
export function agreementPeriodEnd(input: {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly cycleMonths: number;
    readonly periodStart: Date;
}): BillingPeriodEndResult {
    if (input.paymentMethod === 'MANUAL') {
        return {
            periodEnd: nextInstallmentAt({
                entryAt: input.periodStart,
                cycleMonths: input.cycleMonths
            })
        };
    }
    return billingPeriodEnd({ periodStart: input.periodStart, everyMonths: input.cycleMonths });
}
