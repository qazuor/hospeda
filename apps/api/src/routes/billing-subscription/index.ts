import { planCatalogModel } from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import type { SignupRejectionCause, StartSubscriptionRejectionReason } from '@repo/schemas';
import {
    ServiceErrorCode,
    SignupNoticeResponseSchema,
    StartSubscriptionRejectionReasonSchema,
    StartSubscriptionRequestSchema,
    StartSubscriptionResponseSchema,
    VerticalEnumSchema
} from '@repo/schemas';
import { emitBillingFact, ServiceError, startSubscription } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext, isGuestActor } from '../../utils/actor';
import { getAnalyticsFactSink } from '../../utils/analytics/analytics-facts';
import { getClock } from '../../utils/clock';
import { createRouter } from '../../utils/create-app';
import { env } from '../../utils/env';
import { getPaymentProvider } from '../../utils/payment-provider';
import { createErrorResponse } from '../../utils/response-helpers';
import { createProtectedRoute } from '../../utils/route-factory';
import { promoRefusalResponse } from '../billing-promo/redeem';
import { beforeCancelNotice } from './before-cancel-notice';
import {
    protectedCancellationPreviewRoute,
    protectedCancelSubscriptionRoute
} from './cancellation';
import { protectedPausePreviewRoute, protectedPauseRoute, protectedResumeRoute } from './pause';
import { protectedPendingAttemptCancellationRoute } from './pending-attempt-cancellation';
import { protectedPendingAttemptCheckRoute } from './pending-attempt-check';
import { protectedPlanChangeRoute } from './plan-change';
import { protectedPlanChangePreviewRoute } from './plan-change-preview';
import { protectedPricingSituationRoute } from './pricing-situation';
import { protectedReadSubscriptionRoute } from './read';
import { protectedReadManualInstallmentsRoute } from './read-manual-installments';
import { protectedReadOwnSubscriptionsRoute } from './read-mine';
import { protectedReadRememberedPayerEmailRoute } from './read-remembered-payer-email';
import { readSignupNotice } from './read-signup-notice';
import { readSignupWindow } from './read-signup-window';
import { protectedGetOwnReceiptPdfRoute, protectedListOwnReceiptsRoute } from './receipts';
import { touristVipInheritance } from './tourist-vip-inheritance';

const S1_REJECTIONS_WITH_UNPROCESSABLE_ENTITY_STATUS = new Set<StartSubscriptionRejectionReason>([
    'PLAN_NOT_FOR_SALE',
    'PLAN_NOT_SELF_SERVICE'
]);

export const protectedStartSubscriptionRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/',
    summary: 'Start a card subscription',
    description: 'Creates a pending subscription and a loose authorization mandate.',
    tags: ['Billing subscriptions'],
    requestBody: StartSubscriptionRequestSchema,
    responseSchema: StartSubscriptionResponseSchema,
    handler: async (ctx: Context, _params, body) => {
        const actor = getActorFromContext(ctx);
        const parsed = StartSubscriptionRequestSchema.parse(body);
        try {
            const result = await startSubscription(
                {
                    userId: actor.id,
                    billingOptionId: parsed.billingOptionId,
                    returnUrl: env.HOSPEDA_SITE_URL,
                    payerEmail: parsed.payerEmail,
                    // HOS-3104: a discount code typed at checkout, redeemed on the pending row.
                    ...(parsed.promoCode ? { promoCode: parsed.promoCode } : {})
                },
                {
                    provider: getPaymentProvider(),
                    clock: getClock().clock,
                    planPolicy: createPlanCatalogInverse({ reader: planCatalogModel }).planPolicy,
                    beforeCancelNotice,
                    touristVipInheritance
                }
            );
            const signupWindow = await readSignupWindow({
                subscriptionId: result.subscriptionId,
                userId: actor.id
            });
            const vertical = VerticalEnumSchema.safeParse(signupWindow?.vertical);
            const authorizationWindowEndsAt = signupWindow?.authorizationWindowEndsAt;
            if (!signupWindow || !vertical.success || !authorizationWindowEndsAt) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Signup window missing after S1'
                );
            }
            if (
                signupWindow.subscriptionClass === 'PRINCIPAL' &&
                signupWindow.planVersionId &&
                signupWindow.billingOptionId &&
                signupWindow.cycle &&
                signupWindow.amountMinor !== null &&
                signupWindow.currency === 'ARS'
            ) {
                emitBillingFact({
                    sink: getAnalyticsFactSink(),
                    fact: {
                        kind: 'CHECKOUT_STARTED',
                        userId: actor.id,
                        vertical: vertical.data,
                        subscriptionId: result.subscriptionId,
                        subscriptionClass: 'PRINCIPAL',
                        actorKind: 'USER',
                        planVersionId: signupWindow.planVersionId,
                        billingOptionId: signupWindow.billingOptionId,
                        cycle: signupWindow.cycle as
                            | 'monthly'
                            | 'quarterly'
                            | 'semiannual'
                            | 'annual',
                        amountMinor: signupWindow.amountMinor,
                        currency: 'ARS',
                        isSuccession: signupWindow.isSuccession ? true : undefined,
                        occurredAt: signupWindow.createdAt
                    }
                });
            }
            return {
                ...result,
                vertical: vertical.data,
                authorizationWindowEndsAt: authorizationWindowEndsAt.toISOString()
            };
        } catch (error) {
            if (
                error instanceof PaymentProviderError &&
                error.code === 'REJECTED' &&
                error.capability === 'authorize'
            ) {
                // HOS-2728: say why, but only from a measured refusal (RP21); else the generic cause.
                const cause: SignupRejectionCause =
                    error.authorizationRefusal === 'PAYER_EMAIL_NOT_ACCEPTED' ||
                    error.authorizationRefusal === 'PAYER_SITE_MISMATCH'
                        ? error.authorizationRefusal
                        : 'CREATION_FAILED';
                return createErrorResponse(
                    {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message: 'The payment provider rejected the payment details',
                        reason: 'PROVIDER_REJECTED',
                        details: { cause }
                    },
                    ctx,
                    422
                );
            }
            if (
                error instanceof PaymentProviderError &&
                error.capability === 'authorize' &&
                error.transient
            ) {
                // HOS-1968: a throttled or unavailable provider is a retryable 503, never a 500.
                const { kind, retryAfterSeconds } = error.transient;
                return createErrorResponse(
                    {
                        code:
                            kind === 'RATE_LIMITED'
                                ? ServiceErrorCode.PROVIDER_RATE_LIMITED
                                : ServiceErrorCode.SERVICE_UNAVAILABLE,
                        message: 'The payment provider is busy; try again in a minute',
                        reason: kind === 'RATE_LIMITED' ? 'PROVIDER_BUSY' : 'PROVIDER_UNAVAILABLE',
                        ...(retryAfterSeconds === undefined
                            ? {}
                            : { details: { retryAfter: retryAfterSeconds } })
                    },
                    ctx,
                    503,
                    retryAfterSeconds === undefined
                        ? undefined
                        : { 'Retry-After': String(retryAfterSeconds) }
                );
            }
            // HOS-3104: a refused typed code answers like `POST /billing/promo-codes/redeem`.
            const promoRefusal = promoRefusalResponse({ error });
            if (promoRefusal) {
                return createErrorResponse(
                    {
                        code: promoRefusal.code,
                        message: promoRefusal.message,
                        reason: promoRefusal.reason
                    },
                    ctx,
                    promoRefusal.status
                );
            }
            const serviceError = error instanceof ServiceError ? error : null;
            const reason = serviceError
                ? StartSubscriptionRejectionReasonSchema.safeParse(serviceError.reason)
                : null;
            if (
                reason?.success &&
                S1_REJECTIONS_WITH_UNPROCESSABLE_ENTITY_STATUS.has(reason.data)
            ) {
                return createErrorResponse(
                    {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message: serviceError?.message ?? '',
                        reason: reason.data
                    },
                    ctx,
                    422
                );
            }
            throw error;
        }
    }
});

/** Read-only trial notice for the selected billing option before signup. */
export const protectedSignupNoticeRoute = createProtectedRoute({
    method: 'get',
    path: '/signup-notice/{billingOptionId}',
    summary: 'Read the trial notice for a signup option',
    description: 'Returns the selected vertical and the actor trial before confirming signup.',
    tags: ['Billing subscriptions'],
    requestParams: { billingOptionId: z.string().uuid() },
    // HOS-3143: a code typed at checkout, previewed (never redeemed) on the plan summary.
    requestQuery: { promoCode: StartSubscriptionRequestSchema.shape.promoCode },
    responseSchema: SignupNoticeResponseSchema,
    options: {
        middlewares: [
            async (ctx, next) => {
                if (isGuestActor(getActorFromContext(ctx))) {
                    throw new ServiceError(
                        ServiceErrorCode.UNAUTHORIZED,
                        'Authentication required'
                    );
                }
                await next();
            }
        ]
    },
    handler: async (ctx: Context, params: Record<string, unknown>, _body, query) => {
        const promoCode = (query as { readonly promoCode?: string } | undefined)?.promoCode;
        try {
            return await readSignupNotice({
                userId: getActorFromContext(ctx).id,
                billingOptionId: params.billingOptionId as string,
                promoCode
            });
        } catch (error) {
            // HOS-3143: a refused typed code answers exactly like the start does.
            const promoRefusal = promoCode ? promoRefusalResponse({ error }) : null;
            if (!promoRefusal) throw error;
            return createErrorResponse(
                {
                    code: promoRefusal.code,
                    message: promoRefusal.message,
                    reason: promoRefusal.reason
                },
                ctx,
                promoRefusal.status
            );
        }
    }
});

const router = createRouter();
router.route('/', protectedStartSubscriptionRoute);
router.route('/', protectedSignupNoticeRoute);
router.route('/', protectedPendingAttemptCancellationRoute);
router.route('/', protectedPendingAttemptCheckRoute);
export const protectedBillingSubscriptionRoutes = router;

const readRouter = createRouter();
readRouter.route('/', protectedPricingSituationRoute);
readRouter.route('/', protectedReadRememberedPayerEmailRoute);
readRouter.route('/', protectedReadOwnSubscriptionsRoute);
readRouter.route('/', protectedListOwnReceiptsRoute);
readRouter.route('/', protectedGetOwnReceiptPdfRoute);
readRouter.route('/', protectedReadManualInstallmentsRoute);
readRouter.route('/', protectedReadSubscriptionRoute);
readRouter.route('/', protectedCancellationPreviewRoute);
readRouter.route('/', protectedCancelSubscriptionRoute);
readRouter.route('/', protectedPlanChangeRoute);
readRouter.route('/', protectedPlanChangePreviewRoute);
readRouter.route('/', protectedPausePreviewRoute);
readRouter.route('/', protectedPauseRoute);
readRouter.route('/', protectedResumeRoute);

export { readRouter as protectedBillingSubscriptionReadRoutes };
