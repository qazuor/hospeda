import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';
import { IntegrationPlanRefSchema } from './plan-ref.schema.js';

/**
 * The values of `subscription.plan_changed.data.direction` (contract v1, event 8).
 *
 * - `upgrade` / `downgrade`: the plan changed; the verticals' own verdict
 *   (`changeDirection`) on the two plan versions.
 * - `cycle_change`: the subscriber stays on the same plan (`from.planId === to.planId`)
 *   and only the billing cycle changes (`from.cycleMonths !== to.cycleMonths`), e.g.
 *   Pro monthly → Pro annual. Added to v1 as an additive value (HOS-2780 addendum).
 * - `plan_migration`: the change was applied by a plan migration Hospeda launched
 *   (a `PRICE_INCREASE` or `RETIREMENT` migration queued by S37 and applied by S38),
 *   not requested by the subscriber. Takes precedence over the other three
 *   (HOS-2780 D-15, additive value of the addendum).
 */
export const INTEGRATION_PLAN_CHANGE_DIRECTIONS = [
    'upgrade',
    'downgrade',
    'cycle_change',
    'plan_migration'
] as const;

/** `direction` of `subscription.plan_changed`. */
export const IntegrationPlanChangeDirectionSchema = z.enum(INTEGRATION_PLAN_CHANGE_DIRECTIONS);

/** A `direction` of `subscription.plan_changed`. */
export type IntegrationPlanChangeDirection = z.infer<typeof IntegrationPlanChangeDirectionSchema>;

/** `data` of `subscription.plan_changed` (contract v1, event 8). */
export const SubscriptionPlanChangedDataSchema = z
    .object({
        chainId: IntegrationIdSchema,
        direction: IntegrationPlanChangeDirectionSchema,
        fromSubscriptionId: IntegrationIdSchema,
        toSubscriptionId: IntegrationIdSchema,
        from: IntegrationPlanRefSchema,
        to: IntegrationPlanRefSchema,
        effectiveAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `subscription.plan_changed`. */
export type SubscriptionPlanChangedData = z.infer<typeof SubscriptionPlanChangedDataSchema>;
