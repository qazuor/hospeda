import { z } from 'zod';
import {
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationSequenceSchema
} from './integration-common.schema.js';

/**
 * `data` of `payment.released` (contract v1, event 10). Reason `reimputed` is
 * declared and unused in v1: manual reimputation never releases a credited period
 * (owner decision D-7).
 */
export const PaymentReleasedDataSchema = z
    .object({
        creditId: IntegrationIdSchema,
        subscriptionId: IntegrationIdSchema,
        chainId: IntegrationIdSchema,
        sequence: IntegrationSequenceSchema,
        reason: z.enum(['refund', 'reimputed', 'other']),
        releasedAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `payment.released`. */
export type PaymentReleasedData = z.infer<typeof PaymentReleasedDataSchema>;
