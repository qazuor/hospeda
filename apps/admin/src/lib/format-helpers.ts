/**
 * Shared formatting utilities for the admin application.
 *
 * All helpers are thin wrappers around `@repo/i18n` formatting functions,
 * providing consistent null/undefined handling and sensible defaults for
 * the Argentina market (es-AR locale, ARS currency).
 */

import { defaultIntlLocale, formatCurrency, formatDate as i18nFormatDate } from '@repo/i18n';
import { formatCalendarDate } from '@repo/utils';

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

/**
 * Common input for date-formatting helpers.
 */
export interface FormatDateHelperInput {
    /** Date value to format. Accepts a `Date` object, ISO string, or Unix timestamp (ms). */
    readonly date: Date | string | number | null | undefined;
    /**
     * BCP 47 locale string used for formatting (e.g. `'es-AR'`, `'en-US'`).
     * Defaults to `defaultIntlLocale` (`'es-AR'`).
     */
    readonly locale?: string;
}

/**
 * Common input for currency-formatting helpers.
 */
export interface FormatCurrencyHelperInput {
    /** Monetary value in whole units (e.g. pesos, not centavos). */
    readonly value: number | null | undefined;
    /**
     * BCP 47 locale string used for formatting (e.g. `'es-AR'`, `'en-US'`).
     * Defaults to `defaultIntlLocale` (`'es-AR'`).
     */
    readonly locale?: string;
}

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

/**
 * Formats a date as `DD/MM/YYYY` (numeric short date).
 *
 * Returns `'—'` when `date` is `null` or `undefined`.
 *
 * @example
 * ```ts
 * formatShortDate({ date: '2026-03-15', locale: 'es-AR' })
 * // => "15/03/2026"
 * ```
 */
export function formatShortDate({
    date,
    locale = defaultIntlLocale,
    timeZone
}: FormatDateHelperInput & { readonly timeZone?: string }): string {
    if (!date) return '—';
    return i18nFormatDate({
        date,
        locale,
        options: { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }
    });
}

/**
 * Formats a CALENDAR DATE — a value that names a day, with no time of day — as
 * `DD/MM/YYYY`.
 *
 * Use this instead of {@link formatShortDate} whenever the underlying value is
 * a day rather than an instant: a service date, a broadcast date, a "valid
 * from", a promotion window. Two shapes qualify, and both are UTC:
 *
 *   - a Postgres `date`, arriving as a bare `'2026-08-13'`;
 *   - a `timestamptz` written by an `<input type="date">`, which pins it to
 *     `'2026-08-13T00:00:00.000Z'` — what all 13 date pickers in this app do.
 *
 * {@link formatShortDate} renders in the reader's own timezone, which is right
 * for a real instant and wrong for these: at UTC-3 it lands at 21:00 the
 * previous day and the screen shows a date that is off by one. The August 2026
 * smoke found that four separate times before anyone noticed it was one bug
 * (H-09, H-63, H-73, H-84).
 *
 * Returns `'—'` when `date` is absent or names no real day.
 *
 * @example
 * ```ts
 * formatCalendarShortDate({ date: '2026-08-13T00:00:00.000Z', locale: 'es-AR' })
 * // => "13/08/2026"   (formatShortDate would say "12/08/2026")
 * ```
 */
export function formatCalendarShortDate({
    date,
    locale = defaultIntlLocale
}: FormatDateHelperInput): string {
    return (
        formatCalendarDate({
            value: typeof date === 'number' ? new Date(date) : date,
            locale,
            options: { day: '2-digit', month: '2-digit', year: 'numeric' }
        }) ?? '—'
    );
}

/**
 * Formats a date as `DD/MM/YYYY HH:mm` (date with hours and minutes).
 *
 * Returns `'—'` when `date` is `null` or `undefined`.
 *
 * @example
 * ```ts
 * formatDateWithTime({ date: '2026-03-15T10:30:00Z', locale: 'es-AR' })
 * // => "15/03/2026 07:30"
 * ```
 */
export function formatDateWithTime({
    date,
    locale = defaultIntlLocale
}: FormatDateHelperInput): string {
    if (!date) return '—';
    return i18nFormatDate({
        date,
        locale,
        options: {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }
    });
}

/**
 * Formats a date as `DD/MM/YYYY HH:mm:ss` (date with hours, minutes and seconds).
 *
 * Returns `'—'` when `date` is `null` or `undefined`.
 *
 * @example
 * ```ts
 * formatDateWithSeconds({ date: '2026-03-15T10:30:45Z', locale: 'es-AR' })
 * // => "15/03/2026 07:30:45"
 * ```
 */
export function formatDateWithSeconds({
    date,
    locale = defaultIntlLocale
}: FormatDateHelperInput): string {
    if (!date) return '—';
    return i18nFormatDate({
        date,
        locale,
        options: {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        }
    });
}

/**
 * Formats a date with the full month name (e.g. "15 de marzo de 2026 07:30").
 *
 * Returns `'—'` when `date` is `null` or `undefined`.
 *
 * @example
 * ```ts
 * formatLongDate({ date: '2026-03-15T10:30:00Z', locale: 'es-AR' })
 * // => "15 de marzo de 2026 07:30"
 * ```
 */
export function formatLongDate({
    date,
    locale = defaultIntlLocale
}: FormatDateHelperInput): string {
    if (!date) return '—';
    return i18nFormatDate({
        date,
        locale,
        options: {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }
    });
}

// ---------------------------------------------------------------------------
// Currency helpers
// ---------------------------------------------------------------------------

/**
 * Formats a whole-unit ARS amount (e.g. pesos, not centavos).
 *
 * Returns `'$ 0,00'` (or locale equivalent) when `value` is `null` or `undefined`.
 *
 * @example
 * ```ts
 * formatArs({ value: 1500, locale: 'es-AR' })
 * // => "$ 1.500,00"
 * ```
 */
export function formatArs({
    value,
    locale = defaultIntlLocale
}: FormatCurrencyHelperInput): string {
    return formatCurrency({ value: value ?? 0, locale, currency: 'ARS' });
}

/** Locale of every amount of the panel, which is in Spanish only. */
const MONEY_LOCALE = 'es-AR';

/**
 * Formats an amount in minor units (cents) for display, always with two decimals.
 *
 * An unknown currency (`null`) shows the number without a symbol: a manual payment
 * stores none, and guessing pesos would state something false.
 *
 * @param input - The amount in minor units and its currency, if known.
 * @returns The amount in `es-AR` format.
 *
 * @example
 * ```ts
 * formatMinorUnits({ amountMinor: 123456, currency: 'ARS' }) // => "$ 1.234,56"
 * formatMinorUnits({ amountMinor: 123456, currency: null }) // => "1.234,56"
 * ```
 */
export function formatMinorUnits({
    amountMinor,
    currency
}: {
    readonly amountMinor: number;
    readonly currency: string | null;
}): string {
    return new Intl.NumberFormat(MONEY_LOCALE, {
        ...(currency === null ? {} : { style: 'currency', currency }),
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(amountMinor / 100);
}

/** Digits with no thousands separator, or groups of exactly three; then up to two decimals. */
const TYPED_AMOUNT = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/;

/**
 * Reads an amount typed the Argentine way as whole minor units (cents).
 *
 * The comma separates the cents and the dot only groups thousands. It works on the
 * digits of the text and never multiplies a decimal, so nothing is rounded.
 *
 * @param input - The typed text.
 * @returns The minor units, or `null` when the text is not such an amount.
 *
 * @example
 * ```ts
 * parseMajorToMinor({ text: '1.234,5' }) // => 123450
 * parseMajorToMinor({ text: '1234.56' }) // => null
 * ```
 */
export function parseMajorToMinor({ text }: { readonly text: string }): number | null {
    const match = TYPED_AMOUNT.exec(text.trim());
    if (!match?.[1]) return null;
    const minor = Number(`${match[1].replaceAll('.', '')}${(match[2] ?? '').padEnd(2, '0')}`);
    return Number.isSafeInteger(minor) ? minor : null;
}
