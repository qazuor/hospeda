/**
 * The dates of a conversion (HOS-55, U13.15), in the time of Argentina wherever the reader is.
 */
import { defaultIntlLocale, formatDate } from '@repo/i18n';
import { MARKET_TIMEZONE } from '@repo/utils';

/** A date with its time, or a dash when there is none. */
export function formatConversionDate(date: Date | null | undefined): string {
    if (!date) return '—';
    return formatDate({
        date,
        locale: defaultIntlLocale,
        options: {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
            timeZone: MARKET_TIMEZONE
        }
    });
}
