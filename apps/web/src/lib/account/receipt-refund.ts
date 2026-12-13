/**
 * @file receipt-refund.ts
 * @description How a receipt of a refunded payment is described in the «Recibos» list (HOS-3027).
 *
 * The API sends `refund` (the amount refunded so far and when) next to the receipt's own amount.
 * This turns the pair into what the row says: a full refund, or a partial one with what remains.
 * Money is integer minor units; nothing is formatted here.
 */

import type { OwnReceipt } from '@repo/schemas';

/**
 * Currency used to word a refund when the receipt itself carries none (a legacy manual
 * receipt). Hospeda only ever charges in pesos, and the receipt PDF falls back to the
 * same currency for the same case.
 */
export const REFUND_FALLBACK_CURRENCY = 'ARS';

/** What a refunded receipt row shows. */
export interface ReceiptRefundView {
    /**
     * `full` when the refund equals the receipt's amount, `partial` when it is smaller, and
     * `unknown` when the receipt carries no amount to compare with (a manual payment issued
     * before its snapshot existed): then only the refunded sum is known, so the row must not
     * claim that everything came back.
     */
    readonly kind: 'full' | 'partial' | 'unknown';
    /** Refunded so far, minor units. */
    readonly refundedMinor: number;
    /** Receipt amount, minor units; null when the receipt carries none. */
    readonly totalMinor: number | null;
    /** What remains, minor units; null for a full refund or an unknown total. */
    readonly remainingMinor: number | null;
    /** ISO instant of the refund, or null when the record has none. */
    readonly refundedAt: string | null;
    /** Currency of the amounts; null when the receipt carries none. */
    readonly currency: string | null;
}

/**
 * Describes the refund of one receipt. The verdict (full, partial or unknown), the total it was
 * measured against and what remains are decided by the API with the helper the receipt PDF also
 * uses, so the list never recomputes them and cannot disagree with the document.
 *
 * @param input.receipt - A receipt of the own-receipts list.
 * @returns The view, or `null` when the receipt was not refunded.
 */
export function describeReceiptRefund({
    receipt
}: {
    readonly receipt: Pick<OwnReceipt, 'refund'>;
}): ReceiptRefundView | null {
    const { refund } = receipt;
    if (!refund) return null;
    return {
        kind: refund.kind,
        refundedMinor: refund.refundedAmountMinor,
        totalMinor: refund.totalMinor,
        remainingMinor: refund.remainingMinor,
        refundedAt: refund.refundedAt,
        currency: refund.currency
    };
}
