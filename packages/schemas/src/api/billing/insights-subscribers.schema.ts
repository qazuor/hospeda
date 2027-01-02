import { z } from 'zod';
import { BillingCycleSchema } from '../../catalog/plan-publication.schema.js';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { SubscriberSituationSchema } from './subscriber-situation.schema.js';

/** Filters and ordering over resolved subscriber values. */
export const InsightsSubscribersQuerySchema = z.object({
    q: z.string().trim().min(1).max(255).optional(),
    vertical: z.string().min(1).max(64).optional(),
    situation: SubscriberSituationSchema.optional(),
    planId: z.string().uuid().optional(),
    cycle: BillingCycleSchema.optional(),
    paymentMethod: z.enum(['CARD', 'MANUAL']).optional(),
    nextChargeFrom: z.iso.date().optional(),
    nextChargeTo: z.iso.date().optional(),
    includeInternal: createBooleanQueryParam('Include internal accounts'),
    sort: z.enum(['nextChargeAt', 'amount', 'customer', 'since']).default('nextChargeAt'),
    order: z.enum(['asc', 'desc']).default('asc'),
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

/** Last credited charge on the wire. */
export const InsightsLastChargeHttpSchema = z.object({
    at: z.iso.datetime(),
    amountMinor: z.number().int().nullable(),
    source: z.enum(['PROVIDER', 'MANUAL'])
});

/** One resolved subscriber per customer and vertical. */
export const InsightsSubscriberSchema = z.object({
    customer: z
        .object({
            id: z.string().uuid(),
            email: z.string(),
            displayName: z.string().nullable(),
            deleted: z.boolean()
        })
        .nullable(),
    vertical: z.string().nullable(),
    situation: SubscriberSituationSchema,
    subscriptionId: z.string().uuid().nullable(),
    /** Set on the payer of an agreement and on every title that agreement pays. */
    agreementId: z.string().uuid().nullable(),
    planId: z.string().uuid().nullable(),
    plan: z.string().nullable(),
    price: z
        .object({
            amountMinor: z.number().int(),
            cycle: BillingCycleSchema,
            currency: z.string()
        })
        .nullable(),
    nextAmountMinor: z.number().int().nullable(),
    nextChargeAt: z.iso.datetime().nullable(),
    addonsNextAmountMinor: z.number().int().nullable(),
    annualMinor: z.number().int().nullable(),
    internal: z.boolean(),
    paymentMethod: z.string().nullable(),
    lastCharge: InsightsLastChargeHttpSchema.nullable(),
    since: z.iso.datetime().nullable()
});

const count = z.number().int().nonnegative();

/** Summary cards for the non-internal population. */
export const InsightsSubscribersSummarySchema = z.object({
    bySituation: z.record(z.string(), count),
    byVertical: z.record(z.string(), count),
    distinctPayingCustomers: count,
    unfinishedSignups: count,
    unpricedCount: count
});
