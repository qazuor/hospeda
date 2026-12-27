/**
 * @module services/commercial-proposal/proposal-date
 *
 * How a proposal prints a calendar date (HOS-3250). The PDF and the default
 * email share it, so the two never show different days.
 */

import { formatDate } from '@repo/i18n';
import type { CommercialProposalLocale } from '@repo/schemas';

/**
 * Formats a date with no time, such as the last valid day of a proposal, which
 * is already an Argentine calendar day. Both the instant and the time zone are
 * UTC, so no zone conversion can move it to another day.
 *
 * @param input - The `YYYY-MM-DD` date and the language
 * @returns For example `15 de abril de 2026`
 */
export function formatProposalCalendarDate({
    date,
    locale
}: {
    readonly date: string;
    readonly locale: CommercialProposalLocale;
}): string {
    return formatDate({
        date: new Date(`${date}T00:00:00.000Z`),
        locale,
        options: { dateStyle: 'long', timeZone: 'UTC' }
    });
}
