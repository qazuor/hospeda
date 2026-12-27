import { formatDate } from '@repo/i18n';
import { MARKET_TIMEZONE } from '@repo/utils';
import { formatMinorUnits } from '@/lib/format-helpers';

/** The number people quote: `P-0042`, the same as on the PDF. */
export function formatProposalNumber({ number }: { readonly number: number }): string {
    return `P-${String(number).padStart(4, '0')}`;
}

/** The total with its currency spelled out: a bare `$` could be read as dollars. */
export function formatProposalTotal({ amountMinor }: { readonly amountMinor: number }): string {
    return `${formatMinorUnits({ amountMinor, currency: 'ARS' })} ARS`;
}

/**
 * An instant on the Argentine calendar, wherever the reader is: an issue near midnight must
 * show the day the PDF prints.
 */
export function formatProposalInstant({
    date,
    locale,
    withTime = false
}: {
    readonly date: Date | null;
    readonly locale: string;
    readonly withTime?: boolean;
}): string {
    if (!date) return '—';
    return formatDate({
        date,
        locale,
        options: {
            timeZone: MARKET_TIMEZONE,
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {})
        }
    });
}
