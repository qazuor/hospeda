import { z } from 'zod';
import { BillingCycleSchema } from '../../catalog/plan-publication.schema.js';

/**
 * Receipt data snapshot (HOS-2687).
 *
 * The frozen copy of what a receipt says, taken in the SAME transaction that
 * issues it, so a later plan change, price change or promo edit never rewrites
 * a document that was already issued. Stored in `receipt.data_snapshot`
 * (jsonb, nullable: receipts issued before HOS-2687 have none and are never
 * backfilled from today's data).
 *
 * Every part is nullable on its own: the writer stores only what it can prove
 * at issue time and leaves the rest out instead of guessing.
 *
 * Amounts are integers in the currency's minor unit (centavos).
 */

/** One promo code's share of the discount on this payment. */
export const ReceiptSnapshotDiscountSchema = z.object({
    /** Customer-facing promo code. */
    code: z.string().min(1),
    /** How the code discounts. */
    discountKind: z.enum(['PERCENTAGE', 'FIXED']),
    /** Percentage (1..100) or fixed amount in minor units, as the code defined it then. */
    value: z.number().int().positive(),
    /** Minor units this code took off the subtotal. */
    amountMinor: z.number().int().nonnegative()
});
/** One discount line of a receipt snapshot. */
export type ReceiptSnapshotDiscount = z.infer<typeof ReceiptSnapshotDiscountSchema>;

/**
 * Where the snapshot's total comes from:
 * - `CHARGED`: the amount the provider actually charged (`payment.amount`).
 * - `INSTALLMENT_PRICE`: a manual installment, which stores no amount; the total
 *   is the price of the billing option in force for the installment's period,
 *   recorded only when no promo was in force (manual payers cannot redeem one);
 *   for an agreement, the amount of its version in force at that period's start.
 */
export const ReceiptSnapshotTotalSourceSchema = z.enum(['CHARGED', 'INSTALLMENT_PRICE']);
/** Source of a snapshot total. */
export type ReceiptSnapshotTotalSource = z.infer<typeof ReceiptSnapshotTotalSourceSchema>;

/**
 * The money of the receipt. Present only when the breakdown is exact: the
 * discounts add up to `subtotalMinor - totalMinor`, to the centavo.
 */
export const ReceiptSnapshotAmountsSchema = z
    .object({
        currency: z.string().length(3),
        /** List price of the billing option in force at charge time. */
        subtotalMinor: z.number().int().nonnegative(),
        /** One line per promo code, in redemption order. Empty without promos. */
        discounts: z.array(ReceiptSnapshotDiscountSchema),
        totalMinor: z.number().int().nonnegative(),
        totalSource: ReceiptSnapshotTotalSourceSchema
    })
    .superRefine((amounts, ctx) => {
        const discounted = amounts.discounts.reduce((sum, line) => sum + line.amountMinor, 0);
        if (amounts.subtotalMinor - discounted !== amounts.totalMinor) {
            ctx.addIssue({
                code: 'custom',
                path: ['discounts'],
                message: 'Discounts must add up exactly to subtotal minus total'
            });
        }
    });
/** Money part of a receipt snapshot. */
export type ReceiptSnapshotAmounts = z.infer<typeof ReceiptSnapshotAmountsSchema>;

/** The plan the payment was made on. */
export const ReceiptSnapshotPlanSchema = z.object({
    /** The immutable plan version in force at charge time. */
    planVersionId: z.string().uuid(),
    /** Stable plan slug. */
    slug: z.string().min(1),
    /** User-facing plan name (Spanish), resolved at issue time. */
    name: z.string().min(1)
});
/** Plan part of a receipt snapshot. */
export type ReceiptSnapshotPlan = z.infer<typeof ReceiptSnapshotPlanSchema>;

/** The period the payment covers: `start` inclusive, `end` exclusive. */
export const ReceiptSnapshotPeriodSchema = z
    .object({
        start: z.string().datetime(),
        end: z.string().datetime()
    })
    .refine((period) => Date.parse(period.end) > Date.parse(period.start), {
        message: 'Period end must be after its start',
        path: ['end']
    });
/** Period part of a receipt snapshot. */
export type ReceiptSnapshotPeriod = z.infer<typeof ReceiptSnapshotPeriodSchema>;

/** One line of the agreement a payment was made on: a private plan and what it adds. */
export const ReceiptSnapshotAgreementLineSchema = z.object({
    vertical: z.string().min(1),
    /** Name of the line's private plan at issue time. */
    planName: z.string().min(1),
    complements: z.array(
        z.object({
            slug: z.string().min(1),
            name: z.string().min(1),
            quantity: z.number().int().positive()
        })
    )
});
/** One agreement line of a receipt snapshot. */
export type ReceiptSnapshotAgreementLine = z.infer<typeof ReceiptSnapshotAgreementLineSchema>;

/** The commercial agreement the payment was made on (HOS-3558): one price for all its lines. */
export const ReceiptSnapshotAgreementSchema = z.object({
    tradeName: z.string().min(1),
    lines: z.array(ReceiptSnapshotAgreementLineSchema).min(1)
});
/** Agreement part of a receipt snapshot. */
export type ReceiptSnapshotAgreement = z.infer<typeof ReceiptSnapshotAgreementSchema>;

/**
 * Version 1 of the receipt snapshot. The listing or business is NOT part of it:
 * a subscription covers a whole vertical of an account and has no listing
 * column, so no payment names one.
 *
 * A payment of an agreement carries `agreement`, with `plan` and `vertical` null. The key is
 * optional, not nullable: snapshots stored before it parse unchanged, so the version stays 1.
 */
export const ReceiptSnapshotSchema = z.object({
    schemaVersion: z.literal(1),
    amounts: ReceiptSnapshotAmountsSchema.nullable(),
    plan: ReceiptSnapshotPlanSchema.nullable(),
    vertical: z.string().min(1).nullable(),
    cycle: BillingCycleSchema.nullable(),
    period: ReceiptSnapshotPeriodSchema.nullable(),
    agreement: ReceiptSnapshotAgreementSchema.optional()
});
/** A receipt's frozen data. */
export type ReceiptSnapshot = z.infer<typeof ReceiptSnapshotSchema>;
