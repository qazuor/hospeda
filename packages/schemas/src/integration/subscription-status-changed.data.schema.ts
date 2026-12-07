import { z } from 'zod';
import {
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationSubscriptionStatusSchema
} from './integration-common.schema.js';

/** `data` of `subscription.status_changed` (contract v1, event 7). */
export const SubscriptionStatusChangedDataSchema = z
    .object({
        subscriptionId: IntegrationIdSchema,
        chainId: IntegrationIdSchema,
        from: IntegrationSubscriptionStatusSchema,
        to: IntegrationSubscriptionStatusSchema,
        cancellationReason: z.string().min(1).nullable(),
        serviceEndsAt: IntegrationInstantSchema.nullable()
    })
    .strict();

/** `data` of `subscription.status_changed`. */
export type SubscriptionStatusChangedData = z.infer<typeof SubscriptionStatusChangedDataSchema>;
