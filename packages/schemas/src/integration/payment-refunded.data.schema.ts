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
 */
export const PaymentRefundedDataSchema = z
    .object({
        creditId: IntegrationIdSchema.nullable(),
        paymentId: IntegrationIdSchema.nullable(),
        manualPaymentId: IntegrationIdSchema.nullable(),
        refundId: IntegrationIdSchema.nullable(),
        subscriptionId: IntegrationIdSchema,
        chainId: IntegrationIdSchema,
        sequence: IntegrationSequenceSchema,
        kind: z.enum(['refund', 'chargeback']),
        amountMinor: IntegrationAmountMinorSchema,
        partial: z.boolean(),
        executedAt: IntegrationInstantSchema,
        currency: IntegrationCurrencySchema
    })
    .strict();

/** `data` of `payment.refunded`. */
export type PaymentRefundedData = z.infer<typeof PaymentRefundedDataSchema>;
