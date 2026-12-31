import { z } from 'zod';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { VerticalEnumSchema } from '../../enums/index.js';

/** Display states accepted by the charge list. */
export const InsightsChargeStateSchema = z.enum([
    'CHARGED_BACK',
    'PAID',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
    'RETRYING',
    'PENDING',
    'FAILED',
    'MANUAL_AWAITING',
    'MANUAL_UNPAID'
]);
const source = z.enum(['PROVIDER', 'MANUAL']);
const date = z.iso.datetime();

/** Filters over the administrative charge list, using Argentine calendar dates. */
export const InsightsChargesQuerySchema = z.object({
    state: InsightsChargeStateSchema.optional(),
    source: source.optional(),
    vertical: VerticalEnumSchema.optional(),
    inReview: createBooleanQueryParam('Filter by reconciliation review'),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    q: z.string().trim().min(1).max(255).optional(),
    includeInternal: createBooleanQueryParam('Include internal accounts'),
    sort: z.enum(['date', 'dueAt']).default('date'),
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

/** Unified charge row with nullable amounts and ISO instant fields. */
export const InsightsChargeSchema = z.object({
    id: z.string().uuid(),
    source,
    method: z.enum(['MANUAL', 'CARD']),
    subscriptionId: z.string().uuid().nullable(),
    addonInstanceId: z.string().uuid().nullable(),
    customer: z
        .object({
            id: z.string().uuid(),
            email: z.string().nullable(),
            displayName: z.string().nullable()
        })
        .nullable(),
    internal: z.boolean(),
    vertical: z.string().nullable(),
    concept: z.string().nullable(),
    state: InsightsChargeStateSchema.nullable(),
    reasonCode: z.string().nullable(),
    amountMinor: z.number().int().nullable(),
    amountKind: z.enum(['CREDITED', 'EXPECTED', 'IN_REVIEW', 'UNKNOWN']),
    refundedMinor: z.number().int(),
    inReview: z.boolean(),
    createdAt: date,
    creditedAt: date.nullable(),
    undated: z.boolean(),
    periodStart: date.nullable(),
    dueAt: date.nullable()
});
