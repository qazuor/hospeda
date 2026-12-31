import { planCatalogModel } from '@repo/db';
import {
    PermissionEnum,
    SubscriptionPlanChangeParamsSchema,
    SubscriptionPlanChangePreviewQuerySchema,
    SubscriptionPlanChangePreviewResponseSchema
} from '@repo/schemas';
import { entityNotFoundError, previewPlanChange } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { getActorFromContext } from '../../utils/actor';
import { getClock } from '../../utils/clock';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { createProtectedRoute } from '../../utils/route-factory';
import { readSubscription } from './read-subscription';

/**
 * Tell the owner what a plan change does before they confirm it: the path it takes, its amount
 * and its date. It writes nothing and never calls the payment provider.
 */
export const protectedPlanChangePreviewRoute = createProtectedRoute({
    method: 'get',
    path: '/{subscriptionId}/plan-change-preview',
    summary: 'Preview own subscription plan change',
    description: 'Reads the path, amount and date of a plan change without applying it.',
    tags: ['Billing subscriptions'],
    emailUnverifiedOperation: 'READ_OWN',
    requiredPermissions: [PermissionEnum.BILLING_VIEW_OWN],
    requestParams: SubscriptionPlanChangeParamsSchema.shape,
    requestQuery: SubscriptionPlanChangePreviewQuerySchema.shape,
    responseSchema: SubscriptionPlanChangePreviewResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const subscriptionId = params.subscriptionId as string;
        const found = await readSubscription(subscriptionId);
        if (!found || found.subjectId !== actor.id)
            throw entityNotFoundError({ entityName: 'Subscription' });
        const { billingOptionId } = SubscriptionPlanChangePreviewQuerySchema.parse(query);
        const preview = await previewPlanChange(
            { userId: actor.id, subscriptionId, billingOptionId },
            {
                clock: getClock().clock,
                changeDirection: createPlanCatalogInverse({ reader: planCatalogModel })
                    .changeDirection,
                limitAfterPlanChange: getListingAccessPorts().limitAfterPlanChange
            }
        );
        if (preview.outcome === 'SUCCESSION')
            return { ...preview, firstChargeAt: preview.firstChargeAt.toISOString() };
        if (preview.outcome === 'DOWNGRADE')
            return { ...preview, effectiveAt: preview.effectiveAt.toISOString() };
        const { availableFrom, ...rest } = preview;
        return availableFrom ? { ...rest, availableFrom: availableFrom.toISOString() } : rest;
    }
});
