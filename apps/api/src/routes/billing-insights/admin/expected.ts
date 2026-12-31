import { InsightsExpectedMonthSchema, PermissionEnum } from '@repo/schemas';
import { readExpectedMonth } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative read of expected subscription revenue for the current month. */
export const insightsExpectedRoute = createAdminRoute({
    method: 'get',
    path: '/expected',
    summary: 'Read expected subscription revenue',
    description: 'Returns collected, upcoming and overdue amounts from one snapshot.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    responseSchema: InsightsExpectedMonthSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        const result = await readExpectedMonth({ actor }, { clock: getClock().clock });
        auditInsightsRead({ actor, resourceType: 'billingInsightsExpected' });
        return result;
    }
});
