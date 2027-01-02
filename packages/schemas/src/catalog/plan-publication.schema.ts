import { z } from 'zod';
import { PlanPaymentMethodsSchema } from '../api/billing/plan-payment-methods.schema.js';
import { PlanRoleSchema } from './plan-role.js';

/**
 * Zod contracts of the administrative action 18 — *publish a plan version*
 * (HOS-1436, piece V2, AC:V2:6). Creating a plan, publishing a version
 * (retiring by publishing a non-sellable one, or undoing a retire), previewing
 * the confirmation and reading the published result all go through here.
 *
 * The four billing cycles are the closed list of `billing_option.cycle`
 * (`ck_billing_option_cycle`); the request may narrow them with `cycles`, which
 * cause (h) of `G-R3` validates against.
 */

/** The closed list of billing cycles (`billing_option.cycle`). */
export const BILLING_CYCLES = ['monthly', 'quarterly', 'semiannual', 'annual'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export const BillingCycleSchema = z.enum(BILLING_CYCLES);

/**
 * Calendar equivalence of each billing cycle in months, not a commercial value.
 * A quarter is three months by definition, so G7's commercial-value rule does
 * not apply to this canonical conversion.
 */
export const BILLING_CYCLE_MONTHS = {
    monthly: 1,
    quarterly: 3,
    semiannual: 6,
    annual: 12
} as const satisfies Record<BillingCycle, number>;

/** One entitlement a version grants; both quotas present for a metered one. */
export const PlanVersionEntitlementInputSchema = z.object({
    key: z.string().min(1).max(64),
    planQuota: z.number().int().nonnegative().nullable().optional(),
    trialQuota: z.number().int().nonnegative().nullable().optional()
});
export type PlanVersionEntitlementInput = z.infer<typeof PlanVersionEntitlementInputSchema>;

/** One limit a version sets and its value. */
export const PlanVersionLimitInputSchema = z.object({
    key: z.string().min(1).max(64),
    value: z.number().int().nonnegative()
});
export type PlanVersionLimitInput = z.infer<typeof PlanVersionLimitInputSchema>;

/** The price of one billing cycle of a version, in ARS minor units (centavos). */
export const PlanVersionPriceInputSchema = z.object({
    cycle: BillingCycleSchema,
    amount: z.number().int().positive()
});
export type PlanVersionPriceInput = z.infer<typeof PlanVersionPriceInputSchema>;

/**
 * What a version being published declares. `current` is not here: publishing a
 * version always makes it the plan's current one.
 */
export const PlanVersionContentSchema = z.object({
    rank: z.number().int(),
    sellable: z.boolean(),
    trialDays: z.number().int().nonnegative(),
    graceDays: z.number().int().nonnegative(),
    allowsPause: z.boolean(),
    inheritsTouristVip: z.boolean(),
    /**
     * Payment methods the version accepts (HOS-2196). Omitted means "as the current version" (or
     * card-only for a plan's first version), so a republish never silently drops a method.
     */
    paymentMethods: PlanPaymentMethodsSchema.optional(),
    entitlements: z.array(PlanVersionEntitlementInputSchema).default([]),
    limits: z.array(PlanVersionLimitInputSchema).default([]),
    /** Optional subset of the closed cycles, read by cause (h) of `G-R3`. */
    cycles: z.array(BillingCycleSchema).optional(),
    /**
     * Price of each cycle (HOS-4516). A cycle without one keeps the price the current version has
     * for it, so a republish never leaves a plan on sale without a price.
     */
    prices: z
        .array(PlanVersionPriceInputSchema)
        .refine((prices) => new Set(prices.map(({ cycle }) => cycle)).size === prices.length, {
            error: 'Cada ciclo lleva un solo precio'
        })
        .optional()
});
export type PlanVersionContentInput = z.infer<typeof PlanVersionContentSchema>;

/** Preview request: builds the confirmation, writes nothing. */
export const PreviewPlanVersionRequestSchema = PlanVersionContentSchema;
export type PreviewPlanVersionRequest = z.infer<typeof PreviewPlanVersionRequestSchema>;

/**
 * Publish request: the preview plus the explicit `confirmed: true`. What the version adds also
 * reaches the private plans based on the plan; leaving them out needs a reason, which goes to the
 * audit entry (HOS-2211, AC-17.3).
 */
export const PublishPlanVersionRequestSchema = PlanVersionContentSchema.extend({
    confirmed: z.literal(true),
    includePrivatePlans: z.boolean().default(true),
    excludePrivatePlansReason: z.string().trim().min(10).max(300).optional()
}).refine((request) => request.includePrivatePlans || request.excludePrivatePlansReason, {
    message: 'zodError.billing.planPublication.excludePrivatePlansReason.required',
    path: ['excludePrivatePlansReason']
});
export type PublishPlanVersionRequest = z.infer<typeof PublishPlanVersionRequestSchema>;

/** Create-plan request; `role` is accepted only here, never updated. */
export const CreatePlanRequestSchema = z.object({
    vertical: z.string().min(1).max(32),
    slug: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    description: z.string().nullable().optional(),
    pricingOrder: z.number().int().optional(),
    role: PlanRoleSchema.nullable().optional()
});
export type CreatePlanRequest = z.infer<typeof CreatePlanRequestSchema>;

/** One key and what it changes against the current version. */
export const PlanPublicationChangeSchema = z.object({
    key: z.string(),
    kind: z.enum(['entitlement', 'limit', 'setting']),
    from: z.unknown().nullable().optional(),
    to: z.unknown().nullable().optional()
});
export type PlanPublicationChange = z.infer<typeof PlanPublicationChangeSchema>;

/** What the publication gives to the private plans based on the plan (HOS-2211, D45). */
export const PlanPublicationPrivatePlansSchema = z.object({
    affectedPlans: z.array(z.object({ planId: z.string().uuid(), name: z.string() })),
    /** Each key at least one of them gains; `null` is a feature without a quota. */
    additions: z.array(
        z.object({
            kind: z.enum(['FEATURE', 'LIMIT']),
            key: z.string(),
            value: z.number().int().nonnegative().nullable()
        })
    ),
    /** Agreements in force that use those plans. */
    agreementsToNotify: z.number().int().nonnegative()
});
export type PlanPublicationPrivatePlans = z.infer<typeof PlanPublicationPrivatePlansSchema>;

/** One cycle price against the current version; `null` when that side has none. */
export const PlanPublicationPriceSchema = z.object({
    cycle: BillingCycleSchema,
    previousAmount: z.number().int().nullable(),
    newAmount: z.number().int().nullable()
});
export type PlanPublicationPrice = z.infer<typeof PlanPublicationPriceSchema>;

/** The key-by-key confirmation shown before publishing (ACC:18). */
export const PlanPublicationConfirmationSchema = z.object({
    planId: z.string().uuid(),
    vertical: z.string(),
    role: PlanRoleSchema.nullable(),
    sellable: z.boolean(),
    currentVersionId: z.string().uuid().nullable(),
    /** How many customers the version reaches (0 until B3 anchors subscriptions). */
    anchoredCustomers: z.number().int().nonnegative(),
    changes: z.array(PlanPublicationChangeSchema),
    privatePlans: PlanPublicationPrivatePlansSchema,
    /**
     * Present when the version removes or lowers something and private plans are based on the
     * plan: they keep what they have (HOS-2211, AC-17.3).
     */
    privatePlansKeepTheirValues: z.boolean().optional(),
    /** Every cycle either version offers, changed or not (HOS-4516). */
    prices: z.array(PlanPublicationPriceSchema).default([]),
    message: z.string()
});
export type PlanPublicationConfirmation = z.infer<typeof PlanPublicationConfirmationSchema>;

/** The published plan version, as the route returns it. */
export const PublishedPlanVersionSchema = z.object({
    id: z.string().uuid(),
    planId: z.string().uuid(),
    vertical: z.string(),
    rank: z.number().int(),
    sellable: z.boolean(),
    current: z.boolean(),
    trialDays: z.number().int(),
    graceDays: z.number().int(),
    allowsPause: z.boolean(),
    inheritsTouristVip: z.boolean(),
    createdAt: z.string().datetime({ offset: true })
});
export type PublishedPlanVersion = z.infer<typeof PublishedPlanVersionSchema>;
