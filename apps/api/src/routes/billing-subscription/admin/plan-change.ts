import { planCatalogModel } from '@repo/db';
import {
    AdminSubscriptionPlanChangeOptionsResponseSchema,
    AdminSubscriptionPlanChangeParamsSchema,
    AdminSubscriptionPlanChangeRequestSchema,
    AdminSubscriptionPlanChangeResponseSchema,
    PermissionEnum,
    PublicPlanCatalogVerticalSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { assertAgreementStaffAccess, requestPlanChange } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { env } from '../../../utils/env';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createAdminRoute } from '../../../utils/route-factory';
import { readSellablePlanCatalog } from '../../plan-catalog/public/read-sellable-catalog';
import { answer, rejectionAnswer } from '../plan-change';
import { buildPlanChangePorts } from '../plan-change-ports';
import { readSubscription } from '../read-subscription';

const partnerPlanChangeUnsupportedReason = 'PARTNER_PLAN_CHANGE_UNSUPPORTED';

function partnerPlanChangeUnsupported(ctx: Parameters<typeof createErrorResponse>[1]) {
    return createErrorResponse(
        {
            code: ServiceErrorCode.VALIDATION_ERROR,
            message: 'Partner plan changes are not supported.',
            reason: partnerPlanChangeUnsupportedReason,
            details: { reason: partnerPlanChangeUnsupportedReason }
        },
        ctx,
        422
    );
}

/** Plans of an agreement are managed by immutable versions: a child of any vertical and the payer. */
function agreementManaged(ctx: Parameters<typeof createErrorResponse>[1]) {
    const reason = 'AGREEMENT_MANAGED';
    return createErrorResponse(
        { code: ServiceErrorCode.ALREADY_EXISTS, message: reason, reason, details: { reason } },
        ctx,
        409
    );
}

function isAgreementManaged(row: {
    readonly class: string;
    readonly paymentMethod: string | null;
}): boolean {
    return row.class === 'ACUERDO' || row.paymentMethod === 'AGREEMENT';
}

/** Read sellable choices under the same permission and subject guard as ACC_10. */
export const adminPlanChangeOptionsRoute = createAdminRoute({
    method: 'get',
    path: '/{subscriptionId}/plan-change-options',
    summary: 'Read subscription plan change options (ACC:10)',
    description: 'Reads sellable billing choices of this subscription vertical.',
    tags: ['Billing subscriptions', 'Admin'],
    requiredPermissions: [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN],
    requestParams: AdminSubscriptionPlanChangeParamsSchema.shape,
    responseSchema: AdminSubscriptionPlanChangeOptionsResponseSchema,
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const subscriptionId = params.subscriptionId as string;
        const found = await readSubscription(subscriptionId);
        if (!found)
            return createErrorResponse(
                {
                    code: ServiceErrorCode.NOT_FOUND,
                    message: 'Subscription not found',
                    reason: 'SUBSCRIPTION_NOT_FOUND',
                    details: { reason: 'SUBSCRIPTION_NOT_FOUND' }
                },
                ctx,
                404
            );
        assertAgreementStaffAccess({ actor, subject: found.row });
        if (found.subjectId?.toLowerCase() === actor.id.toLowerCase())
            return createErrorResponse(
                {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Administrative action forbidden',
                    reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN',
                    details: { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' }
                },
                ctx,
                403
            );
        if (isAgreementManaged(found.row)) return agreementManaged(ctx);
        if (found.row.vertical === 'partner') return partnerPlanChangeUnsupported(ctx);
        const vertical = PublicPlanCatalogVerticalSchema.parse(found.row.vertical);
        const catalog = await readSellablePlanCatalog({ vertical });
        const inverse = createPlanCatalogInverse({ reader: planCatalogModel });
        const offeredOptions = await Promise.all(
            catalog.plans.flatMap((plan) =>
                plan.billingOptions.map(async (option) => ({
                    billingOptionId: option.id,
                    planId: plan.planId,
                    planName: plan.name,
                    planSlug: plan.slug,
                    planVersionId: plan.planVersionId,
                    cycle: option.cycle,
                    amountMinor: option.amount,
                    currency: option.currency,
                    current: option.id === found.row.billingOptionId,
                    direction:
                        option.id === found.row.billingOptionId
                            ? ('NONE' as const)
                            : found.row.planVersionId
                              ? plan.planVersionId === found.row.planVersionId
                                  ? ('CYCLE' as const)
                                  : (
                                        await inverse.changeDirection({
                                            fromPlanVersionId: found.row.planVersionId,
                                            toPlanVersionId: plan.planVersionId
                                        })
                                    ).direction
                              : ('NONE' as const)
                }))
            )
        );
        auditLog({
            auditEvent: AuditEventType.BILLING_READ,
            actorId: actor.id,
            resourceType: 'subscription',
            resourceId: subscriptionId,
            metadata: { subjectId: found.subjectId }
        });
        return {
            subscriptionId,
            vertical,
            nextChargeAt: found.row.nextChargeAt?.toISOString() ?? null,
            currentCycle: found.currentPlan?.cycle ?? null,
            options:
                found.currentBillingOption && !offeredOptions.some((option) => option.current)
                    ? [
                          { ...found.currentBillingOption, direction: 'NONE' as const },
                          ...offeredOptions
                      ]
                    : offeredOptions
        };
    }
});

/** Execute a confirmed administrative plan change for the subscription owner. */
export const adminPlanChangeRoute = createAdminRoute({
    method: 'post',
    path: '/{subscriptionId}/plan-change',
    summary: 'Change a customer subscription plan (ACC:10)',
    description:
        'Requires explicit confirmation and the ACTIVE status observed by the administrator.',
    tags: ['Billing subscriptions', 'Admin'],
    requiredPermissions: [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN],
    requestParams: AdminSubscriptionPlanChangeParamsSchema.shape,
    requestBody: AdminSubscriptionPlanChangeRequestSchema,
    responseSchema: AdminSubscriptionPlanChangeResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        const input = AdminSubscriptionPlanChangeRequestSchema.parse(body);
        const actor = getActorFromContext(ctx);
        const subscriptionId = params.subscriptionId as string;
        const found = await readSubscription(subscriptionId);
        const reject = (status: 403 | 404 | 409, code: string, reason: string) =>
            createErrorResponse(
                { code, message: reason, reason, details: { reason } },
                ctx,
                status
            );
        if (!found) return reject(404, ServiceErrorCode.NOT_FOUND, 'SUBSCRIPTION_NOT_FOUND');
        assertAgreementStaffAccess({ actor, subject: found.row });
        if (found.subjectId?.toLowerCase() === actor.id.toLowerCase())
            return reject(403, ServiceErrorCode.FORBIDDEN, 'ADMINISTRATIVE_ACTION_FORBIDDEN');
        if (isAgreementManaged(found.row)) return agreementManaged(ctx);
        if (found.row.vertical === 'partner') return partnerPlanChangeUnsupported(ctx);
        if (found.row.status !== input.expectedStatus)
            return reject(409, 'CONFLICT', 'ADMINISTRATIVE_ACTION_STATE_CHANGED');
        if (!found.subjectId)
            return reject(404, ServiceErrorCode.NOT_FOUND, 'SUBSCRIPTION_NOT_FOUND');
        try {
            const result = await requestPlanChange(
                {
                    actor: { id: found.subjectId },
                    subscriptionId,
                    billingOptionId: input.billingOptionId,
                    returnUrl: env.HOSPEDA_SITE_URL
                },
                await buildPlanChangePorts()
            );
            if (result.path === 'REJECTED') {
                const mapped = rejectionAnswer[result.reason];
                return createErrorResponse(
                    {
                        code: mapped.code,
                        message: 'Plan change rejected',
                        reason: result.reason,
                        details: {
                            reason: result.reason,
                            ...(result.reason === 'CHANGE_WINDOW_TOO_SHORT'
                                ? { availableFrom: result.availableFrom.toISOString() }
                                : {})
                        }
                    },
                    ctx,
                    mapped.status
                );
            }
            auditLog({
                auditEvent: AuditEventType.BILLING_MUTATION,
                actorId: actor.id,
                action: 'update',
                resourceType: 'subscription',
                resourceId: subscriptionId,
                metadata: {
                    administrativeAction: 'ACC_10',
                    act: 'PLAN_CHANGE',
                    outcome: result.path,
                    subjectId: found.subjectId,
                    billingOptionId: input.billingOptionId,
                    ...(input.note ? { note: input.note } : {})
                }
            });
            if (result.path === 'SUCCESSION')
                return {
                    outcome: result.path,
                    checkoutUrl: result.checkoutUrl,
                    firstChargeAt: result.firstChargeAt.toISOString(),
                    creditDays: result.creditDays
                };
            if (result.path === 'DOWNGRADE')
                return {
                    outcome: result.path,
                    effectiveAt: result.effectiveAt.toISOString(),
                    amountMinor: result.amountMinor,
                    replaced: result.replaced,
                    surplus: result.surplus
                };
            return { outcome: result.path, amountMinor: result.amountMinor };
        } catch (error) {
            return answer(error, ctx);
        }
    }
});
