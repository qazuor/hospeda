import { InsightsProjectionSchema, PermissionEnum } from '@repo/schemas';
import { readChargeProjection } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative read of the six-month subscription charge projection. */
export const insightsProjectionRoute = createAdminRoute({
    method: 'get',
    path: '/projection',
    summary: 'Read subscription charge projection',
    description: 'Projects subscription charges over the current and next five months.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    responseSchema: InsightsProjectionSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        const result = await readChargeProjection({ actor }, { clock: getClock().clock });
        auditInsightsRead({ actor, resourceType: 'billingInsightsProjection' });
        return result;
    }
});
