import { z } from 'zod';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { VerticalEnumSchema } from '../../enums/index.js';
import { InsightsMonthSchema } from './insights-movement.schema.js';

const state = z.enum(['ACTIVE', 'EXPIRED', 'CONVERTED']);
const count = z.number().int().nonnegative();
const date = z.string().datetime();

/** Filters for the administrative trials list. */
export const InsightsTrialsQuerySchema = z.object({
    state: state.optional(),
    vertical: VerticalEnumSchema.optional(),
    window: z.enum(['today', '7d', 'month']).optional(),
    q: z.string().trim().min(1).max(255).optional(),
    includeInternal: createBooleanQueryParam('Include internal accounts'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

/** One trial in the administrative list. */
export const InsightsTrialSchema = z.object({
    id: z.string().uuid(),
    customer: z.object({
        id: z.string().uuid(),
        email: z.string(),
        displayName: z.string().nullable(),
        internal: z.boolean(),
        deleted: z.boolean()
    }),
    vertical: z.string(),
    state,
    startedAt: date,
    endsAt: date,
    daysLeft: count.nullable(),
    paidAt: date.nullable()
});

const conversion = z.object({
    ended: count,
    converted: count,
    rate: z.number().min(0).max(1).nullable()
});
/** Recent monthly conversion cohorts and their vertical breakdowns. */
export const InsightsTrialConversionSchema = z.array(
    conversion.extend({
        month: InsightsMonthSchema,
        partial: z.boolean(),
        byVertical: z.array(conversion.extend({ vertical: z.string() }))
    })
);
