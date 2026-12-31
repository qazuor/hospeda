import {
    InsightsTrialConversionSchema,
    InsightsTrialSchema,
    InsightsTrialsQuerySchema,
    PermissionEnum
} from '@repo/schemas';
import { listTrials, readTrialConversion } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Administrative list of trials with expiry and payment information. */
export const insightsTrialsRoute = createAdminListRoute({
    method: 'get',
    path: '/trials',
    summary: 'List trials',
    description: 'Lists trials with an actual start date and filters by upcoming expiry.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    requestQuery: InsightsTrialsQuerySchema.shape,
    responseSchema: InsightsTrialSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const filters = InsightsTrialsQuerySchema.parse(query ?? {});
        const { items, total } = await listTrials(
            { actor, ...filters },
            { clock: getClock().clock }
        );
        auditInsightsRead({ actor, resourceType: 'billingInsightsTrials' });
        return {
            items: items.map((item) => ({
                ...item,
                startedAt: item.startedAt.toISOString(),
                endsAt: item.endsAt.toISOString(),
                paidAt: item.paidAt?.toISOString() ?? null
            })),
            pagination: getPaginationResponse(total, filters)
        };
    }
});

/** Administrative read of monthly trial-to-payment conversion. */
export const insightsTrialConversionRoute = createAdminRoute({
    method: 'get',
    path: '/trials/conversion',
    summary: 'Read trial conversion',
    description: 'Returns recent monthly cohorts and their conversion to a paid period.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    responseSchema: InsightsTrialConversionSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        const result = await readTrialConversion({ actor }, { clock: getClock().clock });
        auditInsightsRead({ actor, resourceType: 'billingInsightsTrialConversion' });
        return [...result];
    }
});
