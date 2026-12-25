/**
 * Argentina calendar month of the WhatsApp spend alert (HOS-3020).
 *
 * @module whatsapp/spend/spend-month
 */

import { getQuotaMonthRangeForYearMonth } from '@repo/ai-core';
import type { WhatsAppSpendMonth } from '@repo/service-core';

/** Argentina has had no daylight saving time since 2009. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Days of a new month during which the previous one is still evaluated. */
const PREVIOUS_MONTH_GRACE_DAYS = 2;

/** Builds the month `offset` months away from the Argentina month of `now`. */
function monthOf({ now, offset }: { readonly now: Date; readonly offset: number }) {
    const local = new Date(now.getTime() - ARGENTINA_OFFSET_MS);
    const first = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + offset, 1));
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth() + 1;
    const { monthStart, monthEnd } = getQuotaMonthRangeForYearMonth({ year, month });
    return {
        month: `${year}-${String(month).padStart(2, '0')}`,
        from: monthStart,
        to: monthEnd
    } satisfies WhatsAppSpendMonth;
}

/**
 * The Argentina month that contains `now`.
 *
 * @param input.now - The instant.
 * @returns The month and its instants.
 */
export function currentSpendMonth({ now }: { readonly now: Date }): WhatsAppSpendMonth {
    return monthOf({ now, offset: 0 });
}

/**
 * The months the alert evaluates at `now`: the current one, preceded by the
 * previous one during the first days of a month, so late delivery callbacks and
 * the last hour of a month are still alerted.
 *
 * @param input.now - The instant.
 * @returns One or two months, oldest first.
 */
export function evaluatedSpendMonths({
    now
}: {
    readonly now: Date;
}): readonly WhatsAppSpendMonth[] {
    const day = new Date(now.getTime() - ARGENTINA_OFFSET_MS).getUTCDate();
    const current = monthOf({ now, offset: 0 });
    return day <= PREVIOUS_MONTH_GRACE_DAYS ? [monthOf({ now, offset: -1 }), current] : [current];
}
