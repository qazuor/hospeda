import { z } from 'zod';

/**
 * What was given back for the payment a receipt was issued for (HOS-3027). Absent
 * (`null` on the receipt) when nothing was refunded. A refund equal to the receipt's
 * amount is a full one; a smaller one is partial and the web derives what remains.
 */
export const OwnReceiptRefundSchema = z.object({
    /**
     * `full` when the refund equals the amount paid, `partial` when smaller, `unknown` when the
     * amount paid is unknown. Decided once, server side, with the same helper the PDF uses.
     */
    kind: z.enum(['full', 'partial', 'unknown']),
    /** The amount paid the verdict was measured against; null when unknown. */
    totalMinor: z.number().int().nonnegative().nullable(),
    /** What remains of the amount paid; set only for a partial refund. */
    remainingMinor: z.number().int().nonnegative().nullable(),
    /** Currency of the amounts above; null when the receipt carries none. */
    currency: z.string().length(3).nullable(),
    /** Total refunded so far, in the currency's minor unit. Always positive. */
    refundedAmountMinor: z.number().int().positive(),
    /** When the last refund was executed; null when the record carries no date. */
    refundedAt: z.string().datetime().nullable()
});
/** The refund state of one receipt. */
export type OwnReceiptRefund = z.infer<typeof OwnReceiptRefundSchema>;

/**
 * One receipt in the authenticated account's own list (HOS-2566). Amounts are in
 * the currency's minor unit; a manual payment stores none, so both are null.
 */
export const OwnReceiptSchema = z.object({
    id: z.string().uuid(),
    receiptNumber: z.number().int().positive(),
    issuedAt: z.string().datetime(),
    amountMinor: z.number().int().nonnegative().nullable(),
    currency: z.string().length(3).nullable(),
    conceptKind: z.enum(['PLAN', 'ADDON']),
    conceptName: z.string().nullable(),
    /** Refund state of the payment, or `null`/absent when nothing was refunded (HOS-3027). Optional so a rolling deploy that
     * serves a payload from before this field still parses. */
    refund: OwnReceiptRefundSchema.nullable().optional()
});
/** One receipt of the account's own list. */
export type OwnReceipt = z.infer<typeof OwnReceiptSchema>;

/** Response of `GET /api/v1/protected/billing-subscription/receipts`. */
export const OwnReceiptsResponseSchema = z.object({
    receipts: z.array(OwnReceiptSchema)
});
/** Response of the own-receipts list. */
export type OwnReceiptsResponse = z.infer<typeof OwnReceiptsResponseSchema>;
