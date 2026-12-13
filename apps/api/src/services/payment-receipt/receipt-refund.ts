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
