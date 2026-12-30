import {
    InsightsSubscriberSchema,
    InsightsSubscribersQuerySchema,
    InsightsSubscribersSummarySchema,
    PermissionEnum
} from '@repo/schemas';
import { listSubscribers, summarizeSubscribers } from '@repo/service-core';
import { getUtcInstantForLocalEndOfDay, getUtcInstantForLocalMidnight } from '@repo/utils';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { auditInsightsRead } from './insights-read-audit';

/** Lists the resolved subscriber population. */
export const insightsSubscribersRoute = createAdminListRoute({
    method: 'get',
    path: '/subscribers',
    summary: 'List subscribers',
    description: 'Lists one resolved subscriber per customer and vertical.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    requestQuery: InsightsSubscribersQuerySchema.shape,
    responseSchema: InsightsSubscriberSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { nextChargeFrom, nextChargeTo, includeInternal, ...filters } =
            InsightsSubscribersQuerySchema.parse(query ?? {});
        const { items, total } = await listSubscribers(
            {
                actor,
                ...filters,
                vertical: filters.vertical === 'agreement' ? null : filters.vertical,
                includeInternal: includeInternal ?? false,
                nextChargeFrom: nextChargeFrom
                    ? getUtcInstantForLocalMidnight({ date: nextChargeFrom })
                    : undefined,
                nextChargeTo: nextChargeTo
                    ? getUtcInstantForLocalEndOfDay({ date: nextChargeTo })
                    : undefined
            },
            { clock: getClock().clock }
        );
        auditInsightsRead({ actor, resourceType: 'billingInsightsSubscribers' });
        return {
            items: items.map(({ nextChargeAt, since, lastCharge, ...item }) => ({
                ...item,
                nextChargeAt: nextChargeAt?.toISOString() ?? null,
                since: since?.toISOString() ?? null,
                lastCharge: lastCharge ? { ...lastCharge, at: lastCharge.at.toISOString() } : null
            })),
            pagination: getPaginationResponse(total, filters)
        };
    }
});

/** Counts subscribers by situation and vertical. */
export const insightsSubscribersSummaryRoute = createAdminRoute({
    method: 'get',
    path: '/subscribers/summary',
    summary: 'Summarize subscribers',
    description: 'Counts subscribers excluding internal accounts.',
    tags: ['Billing insights'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    rejectUnknownQuery: true,
    responseSchema: InsightsSubscribersSummarySchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        const summary = await summarizeSubscribers({ actor }, { clock: getClock().clock });
        auditInsightsRead({ actor, resourceType: 'billingInsightsSubscribersSummary' });
        return summary;
    }
});
