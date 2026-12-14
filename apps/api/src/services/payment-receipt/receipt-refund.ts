/**
 * The refund state of a receipt, resolved from the payment it was issued for (HOS-3027).
 *
 * A payment-backed receipt takes the amount from `payment.refunded_amount`, which is
 * what the payment state machine keeps (`REFUNDED` / `PARTIALLY_REFUNDED`). A manual
 * payment has no such column, so its amount is the sum of its executed refunds. The
 * date is always the latest `refund.executed_at`.
 *
 * @module services/payment-receipt/receipt-refund
 */

import type { OwnReceipt } from './receipt-read.js';

/** What was given back for one receipt. */
export interface ReceiptRefund {
    /** Minor units, always positive. */
    readonly refundedAmountMinor: number;
    /** Latest execution instant, or null when no executed refund carries one. */
    readonly refundedAt: Date | null;
}

/**
 * Decides whether a receipt shows a refund.
 *
 * @param input.paymentRefundedMinor - `payment.refunded_amount`, or null for a manual payment.
 * @param input.executedSumMinor - Sum of the EXECUTED refunds of the payment (0 when none).
 * @param input.lastExecutedAt - Latest `refund.executed_at`, or null.
 * @returns The refund, or `null` when nothing was refunded.
 */
export function buildReceiptRefund(input: {
    readonly paymentRefundedMinor: number | null;
    readonly executedSumMinor: number;
    readonly lastExecutedAt: Date | null;
}): ReceiptRefund | null {
    const refundedAmountMinor = input.paymentRefundedMinor ?? input.executedSumMinor;
    if (refundedAmountMinor <= 0) return null;
    return { refundedAmountMinor, refundedAt: input.lastExecutedAt };
}

/** How a refund compares with the amount paid. */
export type ReceiptRefundKind = 'full' | 'partial' | 'unknown';

/**
 * Classifies a refund against the amount paid. With no known total (a manual receipt issued
 * before its snapshot) nothing can be said about "full", so the answer is `unknown` and the
 * document must word only the refunded sum.
 *
 * @param input.refundedMinor - Refunded so far, minor units.
 * @param input.totalMinor - Amount paid, minor units, or null when unknown.
 */
export function classifyReceiptRefund(input: {
    readonly refundedMinor: number;
    readonly totalMinor: number | null;
}): ReceiptRefundKind {
    if (input.totalMinor === null) return 'unknown';
    return input.refundedMinor < input.totalMinor ? 'partial' : 'full';
}

/** What the list and the PDF both say about a refunded receipt. One verdict, two surfaces. */
export interface ReceiptRefundVerdict {
    readonly kind: ReceiptRefundKind;
    readonly refundedAmountMinor: number;
    readonly refundedAt: Date | null;
    /** The amount paid the verdict was measured against; null when unknown. */
    readonly totalMinor: number | null;
    /** What remains of the amount paid; set only for a partial refund. */
    readonly remainingMinor: number | null;
    readonly currency: string | null;
}

/**
 * The amount paid of a receipt, as the document prints it: the snapshot's proven total when
 * the receipt has one, else the payment amount. The only place this choice is made, so the
 * list and the PDF can never classify a refund against different totals.
 */
export function resolveReceiptPaidTotal(input: {
    readonly receipt: Pick<OwnReceipt, 'snapshot' | 'amountMinor' | 'currency'>;
}): { readonly minor: number; readonly currency: string } | null {
    const amounts = input.receipt.snapshot?.amounts ?? null;
    if (amounts) return { minor: amounts.totalMinor, currency: amounts.currency };
    const { amountMinor, currency } = input.receipt;
    return amountMinor !== null && currency !== null ? { minor: amountMinor, currency } : null;
}

/**
 * The refund verdict of a receipt, or `null` when it was not refunded.
 *
 * @param input.receipt - The receipt as read for its owner.
 */
export function describeReceiptRefund(input: {
    readonly receipt: Pick<OwnReceipt, 'snapshot' | 'amountMinor' | 'currency' | 'refund'>;
}): ReceiptRefundVerdict | null {
    const { refund } = input.receipt;
    if (!refund) return null;
    const paid = resolveReceiptPaidTotal({ receipt: input.receipt });
    const totalMinor = paid?.minor ?? null;
    const kind = classifyReceiptRefund({
        refundedMinor: refund.refundedAmountMinor,
        totalMinor
    });
    return {
        kind,
        refundedAmountMinor: refund.refundedAmountMinor,
        refundedAt: refund.refundedAt,
        totalMinor,
        remainingMinor:
            kind === 'partial' && totalMinor !== null
                ? totalMinor - refund.refundedAmountMinor
                : null,
        currency: paid?.currency ?? null
    };
}
