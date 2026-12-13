/**
 * @file receipt-refund.ts
 * @description How a receipt of a refunded payment is described in the «Recibos» list (HOS-3027).
 *
 * The API sends `refund` (the amount refunded so far and when) next to the receipt's own amount.
 * This turns the pair into what the row says: a full refund, or a partial one with what remains.
 * Money is integer minor units; nothing is formatted here.
 */

import type { OwnReceipt } from '@repo/schemas';

/** What a refunded receipt row shows. */
export interface ReceiptRefundView {
    /** `full` when everything (or an unknown total) was given back; `partial` otherwise. */
    readonly kind: 'full' | 'partial';
    /** Refunded so far, minor units. */
    readonly refundedMinor: number;
    /** Receipt amount, minor units; null when the receipt carries none. */
    readonly totalMinor: number | null;
    /** What remains, minor units; null for a full refund or an unknown total. */
    readonly remainingMinor: number | null;
    /** ISO instant of the refund, or null when the record has none. */
    readonly refundedAt: string | null;
}

/**
 * Describes the refund of one receipt.
 *
 * @param input.receipt - A receipt of the own-receipts list.
 * @returns The view, or `null` when the receipt was not refunded.
 */
export function describeReceiptRefund({
    receipt
}: {
    readonly receipt: Pick<OwnReceipt, 'amountMinor' | 'refund'>;
}): ReceiptRefundView | null {
    const { refund, amountMinor } = receipt;
    if (!refund) return null;
    const partial = amountMinor !== null && refund.refundedAmountMinor < amountMinor;
    return {
        kind: partial ? 'partial' : 'full',
        refundedMinor: refund.refundedAmountMinor,
        totalMinor: amountMinor,
        remainingMinor: partial ? amountMinor - refund.refundedAmountMinor : null,
        refundedAt: refund.refundedAt
    };
}
