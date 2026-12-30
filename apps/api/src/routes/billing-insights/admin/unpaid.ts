import { InsightsUnpaidQuerySchema, InsightsUnpaidSchema, PermissionEnum } from '@repo/schemas';
import { listUnpaid } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative list of unpaid subscriptions. */
export const insightsUnpaidRoute = createAdminListRoute({
    method: 'get',
    path: '/unpaid',
    summary: 'List unpaid subscriptions',
    description: 'Lists grace, suspended and overdue subscriptions with current-period amounts.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    requestQuery: InsightsUnpaidQuerySchema.shape,
    responseSchema: InsightsUnpaidSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const filters = InsightsUnpaidQuerySchema.parse(query ?? {});
        const { items, total } = await listUnpaid(
            { actor, ...filters },
            { clock: getClock().clock }
        );
        auditInsightsRead({ actor, resourceType: 'billingInsightsUnpaid' });
        return {
            items: items.map((item) => ({
                ...item,
                since: item.since?.toISOString() ?? null,
                suspendsAt: item.suspendsAt?.toISOString() ?? null
            })),
            pagination: getPaginationResponse(total, filters)
        };
    }
});
