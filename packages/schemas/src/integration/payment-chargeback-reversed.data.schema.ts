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
 */
export const PaymentChargebackReversedDataSchema = z
    .object({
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
