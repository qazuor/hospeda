import { PaymentProviderError, ProviderReadRejectedError } from '@repo/payments';
import {
    PendingAttemptCheckParamsSchema,
    PendingAttemptCheckResponseSchema,
    ServiceErrorCode
} from '@repo/schemas';
import {
    type CloseProviderCancelledAttemptResult,
    closeProviderCancelledAttempt,
    ServiceError
} from '@repo/service-core';
import type { Context } from 'hono';
import type { z } from 'zod';
import { getActorFromContext } from '../../utils/actor';
import { getAnalyticsFactSink } from '../../utils/analytics/analytics-facts';
import { AuditEventType, auditLog } from '../../utils/audit-logger';
import { buildComplementPolicyPorts } from '../../utils/billing-complement-ports';
import { createScheduledChangeCollector } from '../../utils/billing-succession-ports';
import { getClock } from '../../utils/clock';
import { getCoverageNotices } from '../../utils/listing-access/coverage-notices';
import { getPaymentProvider } from '../../utils/payment-provider';
import { createErrorResponse } from '../../utils/response-helpers';
import { createProtectedRoute } from '../../utils/route-factory';

/** What the payer has to do next, from what S41 decided. */
function toOutcome(
    result: CloseProviderCancelledAttemptResult
): z.infer<typeof PendingAttemptCheckResponseSchema>['outcome'] {
    if (result.outcome === 'CLOSED') return 'CLOSED';
    if (result.outcome === 'STILL_PENDING') return 'OPEN';
    if (result.reason === 'ALREADY_DECLINED') return 'CLOSED';
    // Nothing to read at the provider: the stored checkout is the only thing there is.
    if (result.reason === 'NOT_A_LINKED_CARD_ATTEMPT') return 'OPEN';
    if (result.reason === 'AUTHORIZED_AT_PROVIDER' || result.reason === 'HAS_PAYMENT_FACT')
        return 'PROCESSING';
    return 'CHANGED';
}

/**
 * Check the authenticated person's pending attempt with the provider before sending them back
 * to its checkout, and close it when the provider already cancelled it (S41, HOS-4525).
 */
export const protectedPendingAttemptCheckRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{subscriptionId}/pending-attempt-check',
    summary: 'Check own pending signup or plan-change attempt with the provider',
    description:
        'Reads the caller’s pending attempt at the payment provider and closes it when the provider already cancelled it.',
    tags: ['Billing subscriptions'],
    requestParams: PendingAttemptCheckParamsSchema.shape,
    responseSchema: PendingAttemptCheckResponseSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const subscriptionId = params.subscriptionId as string;
        // Closing a successor re-evaluates what S19 retained on the predecessor, as in S40.
        const collector = createScheduledChangeCollector();
        try {
            const result = await closeProviderCancelledAttempt(
                { subscriptionId, userId: actor.id },
                {
                    provider: getPaymentProvider(),
                    clock: getClock().clock,
                    billingFacts: getAnalyticsFactSink(),
                    retainedPayments: {
                        coverageNotices: getCoverageNotices(),
                        complements: buildComplementPolicyPorts(),
                        scheduledChangeApplier: collector.applier
                    }
                }
            );
            await collector.finish();
            if (result.outcome === 'CLOSED')
                auditLog({
                    auditEvent: AuditEventType.BILLING_MUTATION,
                    actorId: actor.id,
                    action: 'update',
                    resourceType: 'subscription',
                    resourceId: subscriptionId,
                    metadata: { subjectId: actor.id, outcome: result.outcome }
                });
            return { subscriptionId, outcome: toOutcome(result) };
        } catch (error) {
            collector.discard();
            if (error instanceof ServiceError && error.code === ServiceErrorCode.NOT_FOUND)
                return createErrorResponse(
                    { code: ServiceErrorCode.NOT_FOUND, message: error.message },
                    ctx,
                    404
                );
            if (error instanceof PaymentProviderError || error instanceof ProviderReadRejectedError)
                return createErrorResponse(
                    {
                        code: ServiceErrorCode.SERVICE_UNAVAILABLE,
                        message: 'The payment provider could not be read; try again in a minute',
                        reason: 'PROVIDER_UNAVAILABLE'
                    },
                    ctx,
                    503
                );
            throw error;
        }
    }
});
