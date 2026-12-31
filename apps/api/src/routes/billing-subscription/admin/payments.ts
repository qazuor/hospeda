import { PermissionEnum, SubscriptionPaymentsResponseSchema } from '@repo/schemas';
import { entityNotFoundError } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { createAdminRoute } from '../../../utils/route-factory';
import { readSubscription } from '../read-subscription';
import { readSubscriptionPayments } from './read-payments';

/**
 * GET /api/v1/admin/billing-subscription/{subscriptionId}/payments — the subscription's provider
 * payments, so an out-of-flow refund can be recorded (action 14) before the reconciliation sweep
 * opens a mark for it (HOS-2929); requires BILLING_SUBSCRIPTION_INSPECT.
 */
export const adminSubscriptionPaymentsRoute = createAdminRoute({
    method: 'get',
    path: '/{subscriptionId}/payments',
    summary: 'Read the payments of a subscription',
    description:
        'Reads the provider payments of one subscription of any class, with whether each can take an out-of-flow refund settlement.',
    tags: ['Billing subscriptions', 'Admin'],
    requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    requestParams: { subscriptionId: z.string().uuid() },
    responseSchema: SubscriptionPaymentsResponseSchema,
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const found = await readSubscription(params.subscriptionId as string);
        if (!found) throw entityNotFoundError({ entityName: 'Subscription' });
        const { subscription, items } = await readSubscriptionPayments({
            subscriptionId: found.row.id
        });
        auditLog({
            auditEvent: AuditEventType.BILLING_READ,
            actorId: actor.id,
            resourceType: 'subscription',
            resourceId: found.row.id,
            metadata: { subjectId: found.subjectId }
        });
        return { subscription, items };
    }
});
