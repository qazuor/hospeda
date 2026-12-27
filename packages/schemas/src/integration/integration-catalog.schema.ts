import { z } from 'zod';
import { PlanFamilySchema } from '../catalog/plan-publication.schema.js';
import {
    IntegrationAddonChargeKindSchema,
    IntegrationAmountMinorSchema,
    IntegrationBillingCycleSchema,
    IntegrationCurrencySchema,
    IntegrationIdSchema,
    IntegrationInstantSchema,
    IntegrationVerticalSchema
} from './integration-common.schema.js';

/**
 * One billing option of a sellable plan in the integration catalog (contract v1,
 * "Catálogo de planes y precios"). List price only: unlike `PlanRef` it carries no
 * `monthlyListAmountMinor` (agreed with the CRM, HOS-2780).
 */
export const IntegrationCatalogOptionSchema = z
    .object({
        billingOptionId: IntegrationIdSchema,
        billingCycle: IntegrationBillingCycleSchema,
        cycleMonths: z.number().int().positive(),
        amountMinor: IntegrationAmountMinorSchema,
        currency: IntegrationCurrencySchema
    })
    .strict();

/** One sellable, current plan version of a vertical in the integration catalog. */
export const IntegrationCatalogPlanSchema = z
    .object({
        planId: IntegrationIdSchema,
        planSlug: z.string().min(1),
        planName: z.string().min(1),
        planVersionId: IntegrationIdSchema,
        rank: z.number().int(),
        /** Category of an accommodation plan (HOS-55); absent on the other verticals. */
        family: PlanFamilySchema.optional(),
        options: z.array(IntegrationCatalogOptionSchema)
    })
    .strict();

/**
 * One vertical of the integration catalog. `trialDays` is null when the vertical has
 * no trial (partner); `plans` is empty when the vertical sells nothing.
 */
export const IntegrationCatalogVerticalSchema = z
    .object({
        vertical: IntegrationVerticalSchema,
        trialDays: z.number().int().nonnegative().nullable(),
        plans: z.array(IntegrationCatalogPlanSchema)
    })
    .strict();

/** One sellable addon product of the integration catalog (`retired_at IS NULL`). */
export const IntegrationCatalogAddonSchema = z
    .object({
        addonId: IntegrationIdSchema,
        slug: z.string().min(1),
        name: z.string().min(1),
        chargeKind: IntegrationAddonChargeKindSchema,
        cycle: IntegrationBillingCycleSchema.nullable(),
        priceMinor: IntegrationAmountMinorSchema,
        currency: IntegrationCurrencySchema,
        compatibleVerticals: z.array(IntegrationVerticalSchema).min(1)
    })
    .strict();

/**
 * Body of `GET /api/v1/integrations/catalog` (contract v1; HOS-2780 spec 7.10 and
 * 8.3). The endpoint itself ships in PR 4; the schema exists from PR 2 so the
 * synthetic example handed to the CRM is validated against it.
 */
export const IntegrationCatalogSchema = z
    .object({
        generatedAt: IntegrationInstantSchema,
        verticals: z.array(IntegrationCatalogVerticalSchema),
        addons: z.array(IntegrationCatalogAddonSchema)
    })
    .strict();

/** The integration catalog response body. */
export type IntegrationCatalog = z.infer<typeof IntegrationCatalogSchema>;
