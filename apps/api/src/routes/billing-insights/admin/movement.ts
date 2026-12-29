import { InsightsMonthSchema, InsightsMovementSchema, PermissionEnum } from '@repo/schemas';
import { readSubscriptionMovement } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative read of the month's subscription movements. */
export const insightsMovementRoute = createAdminRoute({
    method: 'get',
    path: '/movement',
    summary: 'Read subscription movement',
    description: 'Returns monthly movement counts when live capture covers the period.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    requestQuery: { month: InsightsMonthSchema },
    responseSchema: InsightsMovementSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const result = await readSubscriptionMovement(
            { actor, month: InsightsMonthSchema.parse(query?.month) },
            { clock: getClock().clock }
        );
        auditInsightsRead({ actor, resourceType: 'billingInsightsMovement' });
        return result;
    }
});
