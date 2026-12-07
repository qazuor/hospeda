import { z } from 'zod';
import {
    IntegrationAmountMinorSchema,
    IntegrationCurrencySchema,
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationSequenceSchema
} from './integration-common.schema.js';

/**
 * `data` of `payment.refunded` (contract v1, event 11). A chargeback is sent as
 * `kind: 'chargeback'` with `refundId: null` and `partial: false` (D-6).
 *
 * `creditId`, `subscriptionId`, `chainId` and `sequence` are nullable (addendum,
 * owner decision 2026-12-05): a payment that never had a covered period (a
 * `COBRO_DUPLICADO` charge) carries `creditId` and `sequence` null; a one-time addon
 * instance payment also carries `subscriptionId` and `chainId` null. Each is null only
 * when the thing it names does not exist.
 */
export const PaymentRefundedDataSchema = z
    .object({
        creditId: IntegrationIdSchema.nullable(),
        paymentId: IntegrationIdSchema.nullable(),
        manualPaymentId: IntegrationIdSchema.nullable(),
        refundId: IntegrationIdSchema.nullable(),
        subscriptionId: IntegrationIdSchema.nullable(),
        chainId: IntegrationIdSchema.nullable(),
        sequence: IntegrationSequenceSchema.nullable(),
        kind: z.enum(['refund', 'chargeback']),
        amountMinor: IntegrationAmountMinorSchema,
        partial: z.boolean(),
        executedAt: IntegrationInstantSchema,
        currency: IntegrationCurrencySchema
    })
    .strict();

/** `data` of `payment.refunded`. */
export type PaymentRefundedData = z.infer<typeof PaymentRefundedDataSchema>;
