/**
 * @file refund-amount.ts
 * What a refund amount field starts with.
 */

import { formatMinorUnits } from '@/lib/format-helpers';

/**
 * Text an amount field starts with: the same writing `parseMajorToMinor` accepts back.
 *
 * @param input - The known amount in minor units, or `null` when there is none.
 * @returns The amount with a comma for the cents, or an empty text.
 */
export function refundAmountFieldText({
    amountMinor
}: {
    readonly amountMinor: number | null;
}): string {
    return amountMinor === null ? '' : formatMinorUnits({ amountMinor, currency: null });
}
