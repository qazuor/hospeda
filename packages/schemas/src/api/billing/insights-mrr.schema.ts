import { z } from 'zod';

const count = z.number().int().nonnegative();
const group = z.object({ mrrMinor: count, subscriptions: count });
const vertical = z.string().nullable();

/** Current monthly recurring revenue with its principal, add-on, vertical and plan breakdowns. */
export const InsightsMrrSchema = z.object({
    total: group.extend({ annualRunRateMinor: count }),
    byKind: z.object({ principal: group, addon: group, agreement: group }),
    byVertical: z.array(group.extend({ vertical })),
    byPlan: z.array(group.extend({ vertical, planId: z.string().uuid(), planName: z.string() })),
    customers: count,
    leaving: group.extend({ unpricedCount: count }),
    temporaryPromosMinor: count,
    free: z.object({ courtesy: count, permanentGrant: count, customers: count }),
    unpricedCount: count,
    withoutFirstCharge: count,
    generatedAt: z.string().datetime()
});
