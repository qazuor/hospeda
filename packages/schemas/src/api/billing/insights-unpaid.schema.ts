import { z } from 'zod';
import { createBooleanQueryParam } from '../../common/boolean-params.js';

const state = z.enum(['grace', 'suspended', 'overdue']);

/** Filters for the unpaid subscriptions list. */
export const InsightsUnpaidQuerySchema = z.object({
    state: state.optional(),
    q: z.string().trim().min(1).max(255).optional(),
    includeInternal: createBooleanQueryParam('Include internal accounts'),
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

/** Unpaid subscription with a nullable period price and ISO instants. */
export const InsightsUnpaidSchema = z.object({
    id: z.string().uuid(),
    customer: z.object({
        id: z.string().uuid(),
        email: z.string(),
        displayName: z.string().nullable(),
        internal: z.boolean(),
        deleted: z.boolean()
    }),
    vertical: z.string().nullable(),
    plan: z.string().nullable(),
    planId: z.string().uuid().nullable(),
    state,
    since: z.iso.datetime().nullable(),
    suspendsAt: z.iso.datetime().nullable(),
    amountMinor: z.number().int().nullable(),
    cause: z.enum(['CHARGEBACK', 'ARREARS'])
});
