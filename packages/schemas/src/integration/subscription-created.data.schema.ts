import { z } from 'zod';
import {
    IntegrationAddonChargeKindSchema,
    IntegrationAmountMinorSchema,
    IntegrationBillingCycleSchema,
    IntegrationIdSchema,
    IntegrationSubscriptionClassSchema,
    IntegrationSubscriptionStatusSchema
} from './integration-common.schema.js';
import { IntegrationPlanRefSchema } from './plan-ref.schema.js';

/** The addon a `COMPLEMENTO` subscription sells (contract v1, event 6). */
export const IntegrationSubscriptionAddonSchema = z
    .object({
        addonId: IntegrationIdSchema,
        slug: z.string().min(1),
        name: z.string().min(1),
        chargeKind: IntegrationAddonChargeKindSchema,
        cycle: IntegrationBillingCycleSchema.nullable(),
        priceMinor: IntegrationAmountMinorSchema
    })
    .strict();

/** `data` of `subscription.created` (contract v1, event 6). Never for a `LAPIDA`. */
export const SubscriptionCreatedDataSchema = z
    .object({
        subscriptionId: IntegrationIdSchema,
        class: IntegrationSubscriptionClassSchema,
        chainId: IntegrationIdSchema,
        succeedsSubscriptionId: IntegrationIdSchema.nullable(),
        plan: IntegrationPlanRefSchema.nullable(),
        addon: IntegrationSubscriptionAddonSchema.nullable(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        status: IntegrationSubscriptionStatusSchema
    })
    .strict();

/** `data` of `subscription.created`. */
export type SubscriptionCreatedData = z.infer<typeof SubscriptionCreatedDataSchema>;
