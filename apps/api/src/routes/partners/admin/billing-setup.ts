import { planCatalogModel } from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import {
    PartnerBillingSetupParamsSchema,
    PartnerBillingSetupPreviewResponseSchema,
    PartnerBillingSetupRequestSchema,
    PartnerBillingSetupResponseSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import type { Context } from 'hono';
import type { PartnerBillingSetupRejection } from '../../../services/partner-billing-setup/partner-billing-setup.service';
import {
    configurePartnerBilling,
    previewPartnerBillingSetup
} from '../../../services/partner-billing-setup/partner-billing-setup.service';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getClock } from '../../../utils/clock';
import { env } from '../../../utils/env';
import { getPaymentProvider } from '../../../utils/payment-provider';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createAdminRoute } from '../../../utils/route-factory';
import { beforeCancelNotice } from '../../billing-subscription/before-cancel-notice';
import { touristVipInheritance } from '../../billing-subscription/tourist-vip-inheritance';

const REJECTION_ANSWERS: Readonly<
    Record<
        PartnerBillingSetupRejection,
        { readonly status: 403 | 404 | 409 | 422; readonly code: ServiceErrorCode }
    >
> = {
    NOT_FOUND: { status: 404, code: ServiceErrorCode.NOT_FOUND },
    PARTNER_WITHOUT_OWNER: { status: 409, code: ServiceErrorCode.ALREADY_EXISTS },
    COMMITMENT_TAKEN: { status: 409, code: ServiceErrorCode.ALREADY_EXISTS },
    VERTICAL_IN_AGREEMENT: { status: 409, code: ServiceErrorCode.ALREADY_EXISTS },
    PLAN_NOT_FOR_SALE: { status: 422, code: ServiceErrorCode.VALIDATION_ERROR },
    MANUAL_PAYMENT_NOT_AVAILABLE: { status: 422, code: ServiceErrorCode.VALIDATION_ERROR },
    PAYMENT_METHOD_NOT_ACCEPTED: { status: 422, code: ServiceErrorCode.VALIDATION_ERROR },
    ADMINISTRATIVE_ACTION_FORBIDDEN: { status: 403, code: ServiceErrorCode.FORBIDDEN }
};

function isRejection(reason: string | undefined): reason is PartnerBillingSetupRejection {
    return reason !== undefined && Object.hasOwn(REJECTION_ANSWERS, reason);
}

function answerRejection(error: unknown, ctx: Context) {
    // HOS-2196: the card branch calls the provider, so its refusals are answered like the public S1.
    if (
        error instanceof PaymentProviderError &&
        error.capability === 'authorize' &&
        error.code === 'REJECTED'
    ) {
        return createErrorResponse(
            {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'The payment provider rejected the authorization',
                reason: 'PROVIDER_REJECTED'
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
    const reason = error instanceof ServiceError ? error.reason : undefined;
    if (error instanceof ServiceError && isRejection(reason)) {
        const answer = REJECTION_ANSWERS[reason];
        return createErrorResponse(
            { code: answer.code, message: error.message, reason: error.reason },
            ctx,
            answer.status
        );
    }
    throw error;
}

/** GET /api/v1/admin/partners/{id}/billing-setup — read-only action 6 preview (AC:V7:17, ACC:6). */
export const adminPreviewPartnerBillingSetupRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/billing-setup',
    summary: 'Preview Partner billing setup',
    description:
        'Lists sellable Partner billing options and the payment methods each accepts, without writing billing rows.',
    tags: ['Partners', 'Admin'],
    requiredPermissions: [PermissionEnum.PARTNER_CONFIGURE_BILLING],
    requestParams: PartnerBillingSetupParamsSchema.shape,
    responseSchema: PartnerBillingSetupPreviewResponseSchema,
    handler: async (ctx: Context, params) => {
        try {
            return await previewPartnerBillingSetup({
                actor: getActorFromContext(ctx),
                partnerId: params.id as string
            });
        } catch (error) {
            return answerRejection(error, ctx);
        }
    }
});

/** POST /api/v1/admin/partners/{id}/billing-setup — confirmed action 6 act (AC:V7:17, ACC:6). */
export const adminConfigurePartnerBillingRoute = createAdminRoute({
    method: 'post',
    successStatusCode: 200,
    path: '/{id}/billing-setup',
    summary: 'Configure Partner billing',
    description:
        'Creates the Partner owner pending subscription with the chosen payment method (manual installment or card authorization link) after explicit confirmation.',
    tags: ['Partners', 'Admin'],
    requiredPermissions: [PermissionEnum.PARTNER_CONFIGURE_BILLING],
    requestParams: PartnerBillingSetupParamsSchema.shape,
    requestBody: PartnerBillingSetupRequestSchema,
    responseSchema: PartnerBillingSetupResponseSchema,
    handler: async (ctx: Context, params, body) => {
        const request = PartnerBillingSetupRequestSchema.parse(body);
        const actor = getActorFromContext(ctx);
        try {
            const result = await configurePartnerBilling(
                {
                    actor,
                    partnerId: params.id as string,
                    billingOptionId: request.billingOptionId,
                    paymentMethod: request.paymentMethod,
                    reason: request.reason,
                    returnUrl: env.HOSPEDA_SITE_URL
                },
                {
                    provider: getPaymentProvider(),
                    clock: getClock().clock,
                    planPolicy: createPlanCatalogInverse({ reader: planCatalogModel }).planPolicy,
                    beforeCancelNotice,
                    touristVipInheritance
                }
            );
            auditLog({
                auditEvent: AuditEventType.BILLING_MUTATION,
                actorId: actor.id,
                action: 'create',
                resourceType: 'partner',
                resourceId: params.id as string,
                metadata: {
                    administrativeAction: 'ACC_6',
                    paymentMethod: request.paymentMethod,
                    subjectId: params.id as string,
                    reason: request.reason
                }
            });
            return {
                paymentMethod: result.paymentMethod,
                subscriptionId: result.subscriptionId,
                manualPaymentId: result.manualPaymentId,
                periodStart: result.periodStart?.toISOString() ?? null,
                checkoutUrl: result.checkoutUrl,
                authorizationWindowEndsAt: result.authorizationWindowEndsAt.toISOString(),
                created: result.created
            };
        } catch (error) {
            return answerRejection(error, ctx);
        }
    }
});
