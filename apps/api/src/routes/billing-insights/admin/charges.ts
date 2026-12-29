import { InsightsChargeSchema, InsightsChargesQuerySchema, PermissionEnum } from '@repo/schemas';
import { listCharges } from '@repo/service-core';
import { getUtcInstantForLocalMidnight, startOfMarketDay } from '@repo/utils';
import { getActorFromContext } from '../../../utils/actor';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative list of provider and manual charges. */
export const insightsChargesRoute = createAdminListRoute({
    method: 'get',
    path: '/charges',
    summary: 'List charges',
    description: 'Lists charges; from and to are inclusive Argentine calendar days.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    requestQuery: InsightsChargesQuerySchema.shape,
    responseSchema: InsightsChargeSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { from, to, ...filters } = InsightsChargesQuerySchema.parse(query ?? {});
        const { items, total } = await listCharges({
            actor,
            ...filters,
            from: from ? getUtcInstantForLocalMidnight({ date: from }) : undefined,
            to: to
                ? startOfMarketDay({
                      instant: getUtcInstantForLocalMidnight({ date: to }),
                      offsetDays: 1
                  })
                : undefined
        });
        auditInsightsRead({ actor, resourceType: 'billingInsightsCharges' });
        return {
            items: items.map((item) => ({
                ...item,
                createdAt: item.createdAt.toISOString(),
                creditedAt: item.creditedAt?.toISOString() ?? null,
                periodStart: item.periodStart?.toISOString() ?? null,
                dueAt: item.dueAt?.toISOString() ?? null
            })),
            pagination: getPaginationResponse(total, filters)
        };
    }
});
