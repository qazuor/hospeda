import { InsightsMrrSchema, PermissionEnum } from '@repo/schemas';
import { readBusinessMrr } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative read of current recurring revenue. */
export const insightsMrrRoute = createAdminRoute({
    method: 'get',
    path: '/mrr',
    summary: 'Read monthly recurring revenue',
    description:
        'Includes active and grace-period subscriptions with discounts; excludes trials, free coverage and one-time add-ons.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    responseSchema: InsightsMrrSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        const generatedAt = getClock().clock.now();
        const data = await readBusinessMrr({ actor }, { clock: { now: () => generatedAt } });
        auditInsightsRead({ actor, resourceType: 'billingInsightsMrr' });
        return { ...data, generatedAt: generatedAt.toISOString() };
    }
});
