import { z } from 'zod';
import {
    IntegrationAmountMinorSchema,
    IntegrationCurrencySchema,
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationSequenceSchema,
    IntegrationSubscriptionClassSchema
} from './integration-common.schema.js';
import { IntegrationPlanRefSchema } from './plan-ref.schema.js';

/**
 * `data` of `payment.credited` (contract v1, event 9). Never for courtesies,
 * permanent grants or unpaid promos. `kind: 'proration'` is declared and unused
 * in v1 (owner decision D-4).
 */
export const PaymentCreditedDataSchema = z
    .object({
        creditId: IntegrationIdSchema,
        paymentId: IntegrationIdSchema.nullable(),
        manualPaymentId: IntegrationIdSchema.nullable(),
        source: z.enum(['card', 'manual']),
        subscriptionId: IntegrationIdSchema,
        chainId: IntegrationIdSchema,
        subscriptionClass: IntegrationSubscriptionClassSchema,
        sequence: IntegrationSequenceSchema,
        kind: z.enum(['period', 'proration']),
        periodStart: IntegrationInstantSchema,
        periodEnd: IntegrationInstantSchema,
        creditedAt: IntegrationInstantSchema,
        plan: IntegrationPlanRefSchema.nullable(),
        addonInstanceId: IntegrationIdSchema.nullable(),
        chargedAmountMinor: IntegrationAmountMinorSchema,
        currency: IntegrationCurrencySchema
    })
    .strict();

/** `data` of `payment.credited`. */
export type PaymentCreditedData = z.infer<typeof PaymentCreditedDataSchema>;
