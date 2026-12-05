import { z } from 'zod';
import {
    IntegrationAmountMinorSchema,
    IntegrationCurrencySchema,
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationSequenceSchema
} from './integration-common.schema.js';

/**
 * `data` of `payment.chargeback_reversed` (owner decision D-6; proposed addendum,
 * event 13): a `CONTRACARGO` mark was lifted as reversed in Hospeda's favour.
 *
 * `creditId` mirrors `payment.refunded` (spec 7.13): the `covered_period.id` of the
 * charged-back payment, open or released; `null` only when that payment never had a
 * covered period. `sequence` is that credit's `sequence`.
 */
export const PaymentChargebackReversedDataSchema = z
    .object({
        creditId: IntegrationIdSchema.nullable(),
        markId: IntegrationIdSchema,
        paymentId: IntegrationIdSchema.nullable(),
        manualPaymentId: IntegrationIdSchema.nullable(),
        subscriptionId: IntegrationIdSchema,
        chainId: IntegrationIdSchema,
        sequence: IntegrationSequenceSchema,
        amountMinor: IntegrationAmountMinorSchema,
        reversedAt: IntegrationInstantSchema,
        currency: IntegrationCurrencySchema
    })
    .strict();

/** `data` of `payment.chargeback_reversed`. */
export type PaymentChargebackReversedData = z.infer<typeof PaymentChargebackReversedDataSchema>;
