import { planCatalogModel } from '@repo/db';
import {
    AdminSubscriptionPlanChangeOptionsResponseSchema,
    AdminSubscriptionPlanChangeParamsSchema,
    AdminSubscriptionPlanChangeRequestSchema,
    AdminSubscriptionPlanChangeResponseSchema,
    PermissionEnum,
    PublicPlanCatalogVerticalSchema,
    ServiceErrorCode,
    SubscriptionPlanChangePreviewQuerySchema,
    SubscriptionPlanChangePreviewResponseSchema
} from '@repo/schemas';
import {
    entityNotFoundError,
    previewPlanChange,
    readPlanChangeOrigin,
    requestPlanChange,
    resolvePlanChangeTiming
} from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getClock } from '../../../utils/clock';
import { env } from '../../../utils/env';
import { getListingAccessPorts } from '../../../utils/listing-access/ports';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createAdminRoute } from '../../../utils/route-factory';
import { readSellablePlanCatalog } from '../../plan-catalog/public/read-sellable-catalog';
import { answer, rejectionAnswer, rejectionDetails } from '../plan-change';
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

/**
 * The subscription an administrative read is about, or the answer that refuses it: it does not
 * exist, it is the administrator's own, or it is a Partner's.
 */
async function readAdminSubject(
    ctx: Parameters<typeof createErrorResponse>[1],
    { subscriptionId, actorId }: { readonly subscriptionId: string; readonly actorId: string }
) {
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
    if (found.subjectId?.toLowerCase() === actorId.toLowerCase())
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
    if (found.row.vertical === 'partner') return partnerPlanChangeUnsupported(ctx);
    return { found };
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
        const read = await readAdminSubject(ctx, { subscriptionId, actorId: actor.id });
        if (read instanceof Response) return read;
        const { found } = read;
        const vertical = PublicPlanCatalogVerticalSchema.parse(found.row.vertical);
        const catalog = await readSellablePlanCatalog({ vertical });
        const inverse = createPlanCatalogInverse({ reader: planCatalogModel });
        const currentCycle = found.currentPlan?.cycle ?? null;
        // The family the change starts from, read as the change itself reads it (HOS-55).
        const fromFamily = found.subjectId
            ? (await readPlanChangeOrigin({ subscriptionId, userId: found.subjectId })).family
            : null;
        const offeredOptions = await Promise.all(
            catalog.plans.flatMap((plan) =>
                plan.billingOptions.map(async (option) => {
                    const direction =
                        option.id === found.row.billingOptionId || !found.row.planVersionId
                            ? ('NONE' as const)
                            : plan.planVersionId === found.row.planVersionId
                              ? ('CYCLE' as const)
                              : (
                                    await inverse.changeDirection({
                                        fromPlanVersionId: found.row.planVersionId,
                                        toPlanVersionId: plan.planVersionId
                                    })
                                ).direction;
                    return {
                        billingOptionId: option.id,
                        planId: plan.planId,
                        planName: plan.name,
                        planSlug: plan.slug,
                        planVersionId: plan.planVersionId,
                        cycle: option.cycle,
                        amountMinor: option.amount,
                        currency: option.currency,
                        current: option.id === found.row.billingOptionId,
                        direction,
                        timing:
                            direction === 'NONE'
                                ? null
                                : resolvePlanChangeTiming({
                                      direction,
                                      crossesCycle:
                                          direction === 'DOWN' && currentCycle !== option.cycle,
                                      fromFamily,
                                      toFamily: plan.family ?? null
                                  })
                    };
                })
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
            currentCycle,
            options:
                found.currentBillingOption && !offeredOptions.some((option) => option.current)
                    ? [
                          {
                              ...found.currentBillingOption,
                              direction: 'NONE' as const,
                              timing: null
                          },
                          ...offeredOptions
                      ]
                    : offeredOptions
        };
    }
});

/** What the change would leave over, with the lists the change itself validates (HOS-55). */
export const adminPlanChangePreviewRoute = createAdminRoute({
    method: 'get',
    path: '/{subscriptionId}/plan-change-preview',
    summary: 'Preview a customer subscription plan change (ACC:10)',
    description: 'Reads what a plan change leaves to choose, without applying it.',
    tags: ['Billing subscriptions', 'Admin'],
    requiredPermissions: [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN],
    requestParams: AdminSubscriptionPlanChangeParamsSchema.shape,
    requestQuery: SubscriptionPlanChangePreviewQuerySchema.shape,
    responseSchema: SubscriptionPlanChangePreviewResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const subscriptionId = params.subscriptionId as string;
        const read = await readAdminSubject(ctx, { subscriptionId, actorId: actor.id });
        if (read instanceof Response) return read;
        const { subjectId } = read.found;
        if (!subjectId) throw entityNotFoundError({ entityName: 'Subscription' });
        const { billingOptionId } = SubscriptionPlanChangePreviewQuerySchema.parse(query);
        const preview = await previewPlanChange(
            { userId: subjectId, subscriptionId, billingOptionId },
            {
                clock: getClock().clock,
                changeDirection: createPlanCatalogInverse({ reader: planCatalogModel })
                    .changeDirection,
                limitAfterPlanChange: getListingAccessPorts().limitAfterPlanChange
            }
        );
        auditLog({
            auditEvent: AuditEventType.BILLING_READ,
            actorId: actor.id,
            resourceType: 'subscription',
            resourceId: subscriptionId,
            metadata: { subjectId }
        });
        if (preview.outcome === 'SUCCESSION')
            return { ...preview, firstChargeAt: preview.firstChargeAt.toISOString() };
        if (preview.outcome === 'DOWNGRADE')
            return { ...preview, effectiveAt: preview.effectiveAt.toISOString() };
        const { availableFrom, ...rest } = preview;
        return availableFrom ? { ...rest, availableFrom: availableFrom.toISOString() } : rest;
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
        if (found.subjectId?.toLowerCase() === actor.id.toLowerCase())
            return reject(403, ServiceErrorCode.FORBIDDEN, 'ADMINISTRATIVE_ACTION_FORBIDDEN');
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
                    keepSelection: input.keepSelection,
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
                        details: rejectionDetails(result)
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
                    surplus: result.surplus,
                    surpluses: result.surpluses
                };
            return { outcome: result.path, amountMinor: result.amountMinor };
        } catch (error) {
            return answer(error, ctx);
        }
    }
});
