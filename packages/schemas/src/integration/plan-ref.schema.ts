import { z } from 'zod';
import {
    IntegrationAmountMinorSchema,
    IntegrationBillingCycleSchema,
    IntegrationCurrencySchema,
    IntegrationIdSchema,
    IntegrationVerticalSchema
} from './integration-common.schema.js';

/**
 * A plan version and billing option as the contract sends it (`PlanRef`, contract v1).
 *
 * List prices only: what was actually charged travels in the event that charged it
 * (`payment.credited.chargedAmountMinor`). Consumers decide by `cycleMonths`, never
 * by the open `billingCycle` name.
 */
export const IntegrationPlanRefSchema = z
    .object({
        planId: IntegrationIdSchema,
        planSlug: z.string().min(1),
        planName: z.string().min(1),
        planVersionId: IntegrationIdSchema,
        vertical: IntegrationVerticalSchema,
        billingCycle: IntegrationBillingCycleSchema,
        cycleMonths: z.number().int().positive(),
        listAmountMinor: IntegrationAmountMinorSchema,
        monthlyListAmountMinor: IntegrationAmountMinorSchema,
        currency: IntegrationCurrencySchema
    })
    .strict();

/** A `PlanRef` of the integration contract. */
export type IntegrationPlanRef = z.infer<typeof IntegrationPlanRefSchema>;
