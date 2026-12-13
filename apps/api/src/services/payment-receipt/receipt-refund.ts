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
