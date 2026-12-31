import {
    InsightsCollectedMonthSchema,
    InsightsMonthSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { parseInsightsMonth, readCollectedMonth, ServiceError } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative read of collected cash in a market month. */
export const insightsCollectedRoute = createAdminRoute({
    method: 'get',
    path: '/collected',
    summary: 'Read collected cash',
    description: 'Returns gross collections and executed adjustments for an Argentine month.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    requestQuery: { month: InsightsMonthSchema.optional() },
    responseSchema: InsightsCollectedMonthSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { clock } = getClock();
        const currentMonth = parseInsightsMonth({ now: clock.now() }).monthLabel.slice(0, 7);
        const month = InsightsMonthSchema.optional().parse(query?.month) ?? currentMonth;
        if (month > currentMonth) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'Month cannot be in the future'
            );
        }
        const result = await readCollectedMonth({ actor, month }, { clock });
        auditInsightsRead({ actor, resourceType: 'billingInsightsCollected' });
        return result;
    }
});
