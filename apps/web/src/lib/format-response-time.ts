/**
 * @file format-response-time.ts
 * @description Turns an average reply time in minutes into one readable unit:
 * 30925 minutes reads «21 días», not «30925 min».
 */
import { formatNumber } from '@repo/i18n/web';
import type { SupportedLocale } from '@/lib/i18n';

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/**
 * Formats an average reply time for display. It is an average, so one unit is
 * enough: minutes under an hour, hours under a day, days from there. Values
 * under 10 hours or days keep one decimal, where it still changes the reading.
 * `Intl` supplies the unit words and plurals for each locale.
 *
 * @param params.minutes - Average reply time in minutes, zero or more.
 * @param params.locale - Active page locale.
 * @returns The time with its unit, e.g. «25 min», «1,5 horas», «21 días».
 */
export function formatResponseTime({
    minutes,
    locale
}: {
    readonly minutes: number;
    readonly locale: SupportedLocale;
}): string {
    const whole = Math.round(minutes);
    const format = (value: number, unit: 'minute' | 'hour' | 'day') =>
        formatNumber({
            value,
            locale,
            options: {
                style: 'unit',
                unit,
                unitDisplay: unit === 'minute' ? 'short' : 'long',
                maximumFractionDigits: unit !== 'minute' && value < 10 ? 1 : 0
            }
        });

    if (whole < MINUTES_PER_HOUR) return format(whole, 'minute');
    if (whole < MINUTES_PER_DAY) return format(whole / MINUTES_PER_HOUR, 'hour');
    return format(whole / MINUTES_PER_DAY, 'day');
}
