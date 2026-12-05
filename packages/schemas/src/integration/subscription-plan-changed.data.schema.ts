import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';
import { IntegrationPlanRefSchema } from './plan-ref.schema.js';

/** `data` of `subscription.plan_changed` (contract v1, event 8). */
export const SubscriptionPlanChangedDataSchema = z
    .object({
        chainId: IntegrationIdSchema,
        direction: z.enum(['upgrade', 'downgrade']),
        fromSubscriptionId: IntegrationIdSchema,
        toSubscriptionId: IntegrationIdSchema,
        from: IntegrationPlanRefSchema,
        to: IntegrationPlanRefSchema,
        effectiveAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `subscription.plan_changed`. */
export type SubscriptionPlanChangedData = z.infer<typeof SubscriptionPlanChangedDataSchema>;
