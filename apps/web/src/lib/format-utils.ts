/**
 * Formatting utilities for dates, prices, and numbers used across web components.
 *
 * Wraps `@repo/i18n` formatting primitives and adapts them to the web app's
 * `SupportedLocale` type. Provides `formatRelativeTime` which is not available
 * in the shared package.
 *
 * All functions follow the RO-RO pattern and accept short locale codes
 * ('es' | 'en' | 'pt'). Conversion to BCP 47 is handled internally.
 */

import {
    formatDate as i18nFormatDate,
    formatNumber as i18nFormatNumber,
    toBcp47Locale
} from '@repo/i18n/web';

import type { SupportedLocale } from './i18n';

// ---------------------------------------------------------------------------
// Price
// ---------------------------------------------------------------------------

/**
 * Input for {@link formatPrice}.
 */
export interface FormatPriceParams {
    /** Numeric amount in the smallest unit of the currency (e.g. centavos). */
    readonly amount: number;
    /** ISO 4217 currency code. Defaults to `'ARS'` when omitted. */
    readonly currency?: string;
    /** Short locale code used to select formatting conventions. */
    readonly locale: SupportedLocale;
    /** Whether to show decimal digits. Defaults to `false` (no centavos). */
    readonly showDecimals?: boolean;
}

/**
 * Formats a monetary amount into a locale-aware currency string.
 *
 * Internally converts the short locale code to its full BCP 47 equivalent so
 * `Intl.NumberFormat` applies the correct conventions (decimal separator,
 * grouping, currency symbol position).
 *
 * @param params - {@link FormatPriceParams}
 * @returns Formatted currency string (e.g. `"$ 12.500,00"`, `"$29.99"`).
 *
 * @example
 * ```ts
 * formatPrice({ amount: 12500, locale: 'es' })         // "$ 12.500,00"
 * formatPrice({ amount: 29.99, locale: 'en' })         // "$29.99"
 * formatPrice({ amount: 100, currency: 'USD', locale: 'es' }) // "US$ 100,00"
 * ```
 */
export function formatPrice({
    amount,
    currency,
    locale,
    showDecimals = false
}: FormatPriceParams): string {
    const bcp47 = toBcp47Locale(locale);
    const resolvedCurrency = currency ?? 'ARS';
    const options: Intl.NumberFormatOptions = {
        style: 'currency',
        currency: resolvedCurrency,
        ...(showDecimals ? {} : { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    };
    return new Intl.NumberFormat(bcp47, options).format(amount);
}

// ---------------------------------------------------------------------------
// Date
// ---------------------------------------------------------------------------

/**
 * Input for {@link formatDate}.
 */
export interface FormatDateParams {
    /** Date value to format. Accepts `Date`, ISO string, or Unix timestamp (ms). */
    readonly date: Date | string | number;
    /** Short locale code used to select the calendar and formatting conventions. */
    readonly locale: SupportedLocale;
    /**
     * Optional `Intl.DateTimeFormatOptions` to override the default long-form
     * date style (`{ dateStyle: 'long' }`).
     *
     * Default output examples:
     * - `es` → "15 de marzo de 2026"
     * - `en` → "March 15, 2026"
     * - `pt` → "15 de março de 2026"
     */
    readonly options?: Intl.DateTimeFormatOptions;
}

/**
 * Formats a date value into a human-readable, locale-aware string.
 *
 * @param params - {@link FormatDateParams}
 * @returns Formatted date string.
 *
 * @throws {TypeError} When `date` is not a valid date value.
 *
 * @example
 * ```ts
 * formatDate({ date: new Date('2026-03-15'), locale: 'es' })
 * // "15 de marzo de 2026"
 *
 * formatDate({ date: '2026-03-15', locale: 'en' })
 * // "March 15, 2026"
 *
 * formatDate({
 *   date: new Date('2026-03-15'),
 *   locale: 'es',
 *   options: { day: 'numeric', month: 'short' }
 * })
 * // "15 mar"
 * ```
 */
export function formatDate({ date, locale, options }: FormatDateParams): string {
    return i18nFormatDate({ date, locale: toBcp47Locale(locale), options });
}

/**
 * Formats a `YYYY-MM-DD` calendar day as `DD/MM`, the axis label every daily
 * series of the account area uses. Works on the string, so no time zone can move
 * the day.
 *
 * @param params - `isoDay`: a `YYYY-MM-DD` day.
 * @returns The day and month, e.g. `"17/12"`.
 */
export function formatDayMonth({ isoDay }: { readonly isoDay: string }): string {
    return `${isoDay.slice(8, 10)}/${isoDay.slice(5, 7)}`;
}

/**
 * Formats a date as a month-and-year label with ONLY the first letter upper-cased.
 *
 * Intl yields lower-case Spanish/Portuguese month names joined by a lower-case
 * preposition ("agosto de 2026"). CSS `text-transform: capitalize` upper-cases
 * every word and produces "Agosto De 2026" (HOS-869), so the casing is done here.
 *
 * @param params - Date and locale.
 * @returns The label, e.g. "Agosto de 2026" (es/pt) or "August 2026" (en).
 */
export function formatMonthYearLabel({ date, locale }: FormatMonthYearLabelParams): string {
    const label = formatDate({ date, locale, options: { month: 'long', year: 'numeric' } });
    return label.charAt(0).toLocaleUpperCase(toBcp47Locale(locale)) + label.slice(1);
}

/** Input for {@link formatMonthYearLabel}. */
export interface FormatMonthYearLabelParams {
    /** Any date inside the month to label. */
    readonly date: Date;
    /** Short locale code. */
    readonly locale: SupportedLocale;
}

// ---------------------------------------------------------------------------
// Event detail date range (HOS-280 — month-only precision)
// ---------------------------------------------------------------------------

/**
 * Input for {@link formatEventDetailDateRange}.
 */
export interface FormatEventDetailDateRangeParams {
    /** Event start date value. Accepts `Date` or ISO string. */
    readonly startDate: Date | string;
    /** Optional event end date value. */
    readonly endDate?: Date | string | null;
    /**
     * Date precision (HOS-280). Defaults to `'EXACT'` (today's behavior:
     * full day-precision start/end labels, unchanged).
     */
    readonly precision?: 'EXACT' | 'MONTH';
    /** Short locale code used to select formatting conventions. */
    readonly locale: SupportedLocale;
}

/**
 * Result of {@link formatEventDetailDateRange}.
 *
 * `'EXACT'` keeps the pre-existing two-part shape (`startLabel`/`endLabel`,
 * rendered by the caller with its own separator) so `EventDetailHeader`'s
 * current EXACT markup stays byte-for-byte identical. `'MONTH'` collapses to
 * a single pre-joined `label` because the month/year range logic (same
 * month, cross-month same year, cross-year) is not a simple two-value join.
 */
export type FormatEventDetailDateRangeResult =
    | { readonly precision: 'EXACT'; readonly startLabel: string; readonly endLabel: string | null }
    | { readonly precision: 'MONTH'; readonly label: string };

/**
 * Formats an event's start/end date for the detail page header.
 *
 * For `'EXACT'` precision this reproduces the existing `EventDetailHeader`
 * output verbatim (two independent `formatDate` calls with the default
 * long-form date style).
 *
 * For `'MONTH'` precision the day-of-month is a storage placeholder (always
 * the 1st) and MUST be ignored — the result is a month/year label:
 * - No end date, or end in the same month+year as start: a single
 *   month-year label (e.g. `'febrero de 2027'`).
 * - End in a different month, same year: `'febrero – marzo de 2027'`
 *   (start month name only, en dash, full end month+year — year appears once).
 * - End in a different year: `'febrero de 2027 – marzo de 2028'` (full
 *   month+year on both sides).
 *
 * `timeZone: 'UTC'` is forced on every `Intl` call so the calendar month
 * read from the stored placeholder date never shifts backward a day/month
 * in a non-UTC runtime timezone (the same class of bug documented in
 * `formatDate`'s BETA-88 test coverage).
 *
 * @param params - {@link FormatEventDetailDateRangeParams}
 * @returns {@link FormatEventDetailDateRangeResult}
 *
 * @example
 * ```ts
 * formatEventDetailDateRange({
 *   startDate: '2027-02-01T00:00:00.000Z',
 *   precision: 'MONTH',
 *   locale: 'es',
 * });
 * // { precision: 'MONTH', label: 'febrero de 2027' }
 *
 * formatEventDetailDateRange({
 *   startDate: '2027-02-01T00:00:00.000Z',
 *   endDate: '2027-03-01T00:00:00.000Z',
 *   precision: 'MONTH',
 *   locale: 'es',
 * });
 * // { precision: 'MONTH', label: 'febrero – marzo de 2027' }
 * ```
 */
export function formatEventDetailDateRange({
    startDate,
    endDate,
    precision = 'EXACT',
    locale
}: FormatEventDetailDateRangeParams): FormatEventDetailDateRangeResult {
    if (precision !== 'MONTH') {
        return {
            precision: 'EXACT',
            startLabel: formatDate({ date: startDate, locale }),
            endLabel: endDate ? formatDate({ date: endDate, locale }) : null
        };
    }

    const start = startDate instanceof Date ? startDate : new Date(startDate);
    const end = endDate ? (endDate instanceof Date ? endDate : new Date(endDate)) : null;

    const monthYearOptions: Intl.DateTimeFormatOptions = {
        year: 'numeric',
        month: 'long',
        timeZone: 'UTC'
    };
    const monthOnlyOptions: Intl.DateTimeFormatOptions = { month: 'long', timeZone: 'UTC' };

    const startMonthYearLabel = formatDate({ date: start, locale, options: monthYearOptions });

    if (!end) {
        return { precision: 'MONTH', label: startMonthYearLabel };
    }

    const sameMonthAndYear =
        start.getUTCFullYear() === end.getUTCFullYear() &&
        start.getUTCMonth() === end.getUTCMonth();
    if (sameMonthAndYear) {
        return { precision: 'MONTH', label: startMonthYearLabel };
    }

    const endMonthYearLabel = formatDate({ date: end, locale, options: monthYearOptions });

    if (start.getUTCFullYear() === end.getUTCFullYear()) {
        const startMonthOnlyLabel = formatDate({ date: start, locale, options: monthOnlyOptions });
        return { precision: 'MONTH', label: `${startMonthOnlyLabel} – ${endMonthYearLabel}` };
    }

    return { precision: 'MONTH', label: `${startMonthYearLabel} – ${endMonthYearLabel}` };
}

/**
 * Input for {@link formatEventDetailDateRangeCompact}.
 */
export interface FormatEventDetailDateRangeCompactParams {
    /** Event start date value. Accepts `Date` or ISO string. */
    readonly startDate: Date | string;
    /** Optional event end date value. */
    readonly endDate?: Date | string | null;
    /** Date precision (HOS-280). Defaults to `'EXACT'`. */
    readonly precision?: 'EXACT' | 'MONTH';
    /** Short locale code used to select formatting conventions. */
    readonly locale: SupportedLocale;
}

/**
 * Result of {@link formatEventDetailDateRangeCompact}.
 */
export interface FormatEventDetailDateRangeCompactResult {
    /** Single pre-joined, abbreviated label for the whole range. */
    readonly label: string;
}

/**
 * Abbreviated single-line variant of {@link formatEventDetailDateRange}, for
 * narrow viewports where the long form wraps mid-date.
 *
 * The long form prints two fully independent dates joined by a separator, so
 * `5 de septiembre de 2026 – 12 de septiembre de 2026` repeats the month and
 * the year and breaks across two ragged lines under ~640px. This variant
 * delegates to `Intl.DateTimeFormat.prototype.formatRange`, which collapses
 * whatever the two endpoints share AND honours each locale's field order —
 * something string concatenation cannot do (`en` puts the month first, so a
 * hand-built `"{day} – {day} {month} {year}"` would be wrong there):
 *
 * | case          | es                      | en                    |
 * |---------------|-------------------------|-----------------------|
 * | same month    | `5–12 sept 2026`        | `Sep 5 – 12, 2026`    |
 * | same year     | `28 ago – 3 sept 2026`  | `Aug 28 – Sep 3, 2026`|
 * | crosses years | `28 dic 2026 – 3 ene 2027` | `Dec 28, 2026 – Jan 3, 2027` |
 *
 * `'MONTH'` precision drops the day entirely, matching the long form's rule
 * that the stored day-of-month is a placeholder.
 *
 * `timeZone: 'UTC'` is forced for the same reason as the long form: the stored
 * date must not shift a day/month in a non-UTC runtime timezone.
 *
 * @param params - {@link FormatEventDetailDateRangeCompactParams}
 * @returns {@link FormatEventDetailDateRangeCompactResult}
 *
 * @example
 * ```ts
 * formatEventDetailDateRangeCompact({
 *   startDate: '2026-09-05T00:00:00.000Z',
 *   endDate: '2026-09-12T00:00:00.000Z',
 *   locale: 'es',
 * }); // → { label: '5–12 sept 2026' }
 * ```
 */
export function formatEventDetailDateRangeCompact({
    startDate,
    endDate,
    precision = 'EXACT',
    locale
}: FormatEventDetailDateRangeCompactParams): FormatEventDetailDateRangeCompactResult {
    const start = startDate instanceof Date ? startDate : new Date(startDate);
    const end = endDate ? (endDate instanceof Date ? endDate : new Date(endDate)) : null;

    const options: Intl.DateTimeFormatOptions =
        precision === 'MONTH'
            ? { year: 'numeric', month: 'short', timeZone: 'UTC' }
            : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' };

    const formatter = new Intl.DateTimeFormat(locale, options);

    if (!end) {
        return { label: formatter.format(start) };
    }

    // `formatRange` emits a single endpoint on its own when both sides format
    // identically (e.g. two days inside one month at MONTH precision), so the
    // same-value case needs no special handling here.
    return { label: formatter.formatRange(start, end) };
}

// ---------------------------------------------------------------------------
// Relative time
// ---------------------------------------------------------------------------

/**
 * Input for {@link formatRelativeTime}.
 */
export interface FormatRelativeTimeParams {
    /** The date to express relative to now. Accepts `Date`, ISO string, or Unix timestamp (ms). */
    readonly date: Date | string | number;
    /** Short locale code used to select language and formatting conventions. */
    readonly locale: SupportedLocale;
}

/**
 * Converts a past or future date to a relative time string (e.g. "hace 3 dias").
 *
 * Uses `Intl.RelativeTimeFormat` with `'auto'` numeric style so small differences
 * use words ("yesterday", "ayer") while larger ones fall back to numbers.
 *
 * The most appropriate time unit is chosen automatically:
 * - < 60 s   → seconds
 * - < 60 min → minutes
 * - < 24 h   → hours
 * - < 30 d   → days
 * - < 12 mo  → months
 * - otherwise → years
 *
 * @param params - {@link FormatRelativeTimeParams}
 * @returns Locale-aware relative time string.
 *
 * @example
 * ```ts
 * // Assuming current time is 2026-03-06T12:00:00Z
 * formatRelativeTime({ date: new Date('2026-03-05'), locale: 'es' })
 * // "ayer"
 *
 * formatRelativeTime({ date: new Date('2026-02-04'), locale: 'en' })
 * // "last month"
 *
 * formatRelativeTime({ date: new Date('2025-03-06'), locale: 'pt' })
 * // "ano passado"
 * ```
 */
export function formatRelativeTime({ date, locale }: FormatRelativeTimeParams): string {
    const bcp47 = toBcp47Locale(locale);
    const rtf = new Intl.RelativeTimeFormat(bcp47, { numeric: 'auto' });

    const now = Date.now();
    const target = date instanceof Date ? date.getTime() : new Date(date).getTime();
    const diffMs = target - now;
    const diffSec = Math.round(diffMs / 1000);
    const absSeconds = Math.abs(diffSec);

    if (absSeconds < 60) {
        return rtf.format(diffSec, 'second');
    }

    const diffMin = Math.round(diffSec / 60);
    if (Math.abs(diffMin) < 60) {
        return rtf.format(diffMin, 'minute');
    }

    const diffHour = Math.round(diffMin / 60);
    if (Math.abs(diffHour) < 24) {
        return rtf.format(diffHour, 'hour');
    }

    const diffDay = Math.round(diffHour / 24);
    if (Math.abs(diffDay) < 30) {
        return rtf.format(diffDay, 'day');
    }

    const diffMonth = Math.round(diffDay / 30);
    if (Math.abs(diffMonth) < 12) {
        return rtf.format(diffMonth, 'month');
    }

    const diffYear = Math.round(diffDay / 365);
    return rtf.format(diffYear, 'year');
}

// ---------------------------------------------------------------------------
// Number
// ---------------------------------------------------------------------------

/**
 * Input for {@link formatNumber}.
 */
export interface FormatNumberParams {
    /** The numeric value to format. */
    readonly value: number;
    /** Short locale code used to select decimal/grouping separator conventions. */
    readonly locale: SupportedLocale;
    /** Optional `Intl.NumberFormatOptions` to customize the output. */
    readonly options?: Intl.NumberFormatOptions;
}

/**
 * Formats a number using locale-specific conventions.
 *
 * @param params - {@link FormatNumberParams}
 * @returns Locale-aware formatted number string.
 *
 * @example
 * ```ts
 * formatNumber({ value: 1234567.89, locale: 'es' })  // "1.234.567,89"
 * formatNumber({ value: 1234567.89, locale: 'en' })  // "1,234,567.89"
 * formatNumber({ value: 0.5, locale: 'pt', options: { style: 'percent' } }) // "50%"
 * ```
 */
export function formatNumber({ value, locale, options }: FormatNumberParams): string {
    return i18nFormatNumber({ value, locale: toBcp47Locale(locale), options });
}
