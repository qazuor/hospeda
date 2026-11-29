/**
 * @file ai-quota-reset-date.ts
 * @description Reset-date helpers for the monthly AI quota counters (HOS-2674).
 *
 * Every AI quota renews at 00:00 of the 1st in the market time zone, so the date
 * shown to a viewer must be formatted in that zone, never in the browser's
 * (a viewer in UTC-8 would otherwise read "30 de noviembre" for a reset that
 * happens on the 1st).
 *
 * @module lib/ai-quota-reset-date
 */

import { getLocalMonthWindow, MARKET_TIMEZONE } from '@repo/utils';
import type { SupportedLocale } from '@/lib/i18n';

/** Input of {@link formatAiQuotaResetDate}. */
export interface FormatAiQuotaResetDateInput {
    /** The renewal instant: an ISO string or a `Date` (first instant of the next market month). */
    readonly resetsAt: string | Date;
    readonly locale: SupportedLocale;
}

/**
 * Formats the renewal date of an AI quota in the market time zone.
 *
 * @param input - {@link FormatAiQuotaResetDateInput}
 * @returns A long day-and-month label, e.g. `1 de diciembre`.
 */
export function formatAiQuotaResetDate({ resetsAt, locale }: FormatAiQuotaResetDateInput): string {
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        timeZone: MARKET_TIMEZONE
    }).format(new Date(resetsAt));
}

/**
 * Computes the next renewal instant locally, for viewers that cannot call the
 * usage endpoint (guests). It is the same function the API uses, so the result
 * is the same instant as the endpoint's `resetsAt`.
 *
 * @param input.now - The reference instant (defaults to the current time).
 * @returns `{ resetsAt }`: first instant of the next market-time month, as an ISO string.
 */
export function resolveAiQuotaResetsAt({ now = new Date() }: { readonly now?: Date } = {}): {
    readonly resetsAt: string;
} {
    return { resetsAt: getLocalMonthWindow({ instant: now }).nextMonthStart.toISOString() };
}
