import {
    AdminSubscriptionStatusSchema,
    AgreementEndInputSchema,
    AgreementVersionApplyInputSchema,
    PermissionEnum
} from '@repo/schemas';
import {
    abandonAgreementVersion,
    applyAgreementVersion,
    endAgreement,
    mapAgreementQueryError,
    realignAgreementChildren,
    withdrawAgreement
} from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor.js';
import { AuditEventType, auditLog } from '../../../utils/audit-logger.js';
import { getClock } from '../../../utils/clock.js';
import { getCoverageNotices } from '../../../utils/listing-access/coverage-notices.js';
import { createAdminRoute } from '../../../utils/route-factory.js';
import { buildSelfCancellationPorts } from '../../billing-subscription/cancellation-ports.js';

function audit({
    actorId,
    agreementId,
    action
}: {
    actorId: string;
    agreementId: string;
    action: string;
}) {
    auditLog({
        auditEvent: AuditEventType.BILLING_MUTATION,
        actorId,
        action: 'update',
        resourceType: 'agreement',
        resourceId: agreementId,
        metadata: { administrativeAction: 'ACC_28', act: action }
    });
}

/** Retry an applying decrease, optionally confirming the provider's unexpected amount. */
export const adminApplyAgreementVersionRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions/{versionId}/apply',
    tags: ['Billing'],
    summary: 'Apply an agreement decrease',
    description: 'Reads and reconciles a pending decrease.',
    successStatusCode: 200,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid(), versionId: z.uuid() },
    requestBody: AgreementVersionApplyInputSchema,
    requestBodyRequired: false,
    responseSchema: z.strictObject({ versionId: z.uuid(), status: z.enum(['ACTIVE', 'APPLYING']) }),
    handler: async (ctx, params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const result = await applyAgreementVersion(
            {
                actor,
                agreementId,
                versionId: params.versionId as string,
                ...AgreementVersionApplyInputSchema.parse(body ?? {})
            },
            buildSelfCancellationPorts()
        ).catch(mapAgreementQueryError);
        audit({ actorId: actor.id, agreementId, action: 'apply' });
        return result;
    }
});

/** Abandon a pending decrease only after checking the provider's current amount. */
export const adminAbandonAgreementVersionRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions/{versionId}/abandon',
    tags: ['Billing'],
    summary: 'Abandon an agreement decrease',
    description: 'Closes a decrease or promotes an already applied amount.',
    successStatusCode: 200,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid(), versionId: z.uuid() },
    responseSchema: z.strictObject({ versionId: z.uuid(), status: z.literal('FAILED') }),
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const result = await abandonAgreementVersion(
            { actor, agreementId, versionId: params.versionId as string },
            buildSelfCancellationPorts()
        ).catch(mapAgreementQueryError);
        audit({ actorId: actor.id, agreementId, action: 'abandon' });
        return result;
    }
});

/** Withdraw the offered version and revoke its links. */
export const adminWithdrawAgreementRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/withdraw',
    tags: ['Billing'],
    summary: 'Withdraw an agreement offer',
    description: 'Withdraws an offer and closes its pending family.',
    successStatusCode: 200,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid() },
    responseSchema: z.strictObject({ agreementId: z.uuid(), versionId: z.uuid() }),
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const result = await withdrawAgreement(
            { actor, agreementId },
            buildSelfCancellationPorts()
        ).catch(mapAgreementQueryError);
        audit({ actorId: actor.id, agreementId, action: 'withdraw' });
        return result;
    }
});

/** End service immediately or at the end of the current paid period. */
export const adminEndAgreementRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/end',
    tags: ['Billing'],
    summary: 'End an agreement',
    description: 'Applies the shared CARD and MANUAL end-mode matrix.',
    successStatusCode: 200,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid() },
    requestBody: AgreementEndInputSchema,
    responseSchema: z.strictObject({ serviceEndsAt: z.iso.datetime() }),
    handler: async (ctx, params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const ports = buildSelfCancellationPorts();
        const now = ports.clock.now();
        const result = await endAgreement(
            { actor, agreementId, ...AgreementEndInputSchema.parse(body) },
            { ...ports, clock: { now: () => now } }
        ).catch(mapAgreementQueryError);
        audit({ actorId: actor.id, agreementId, action: 'end' });
        return {
            serviceEndsAt: (result.mode === 'SCHEDULED'
                ? result.cancellation.serviceEndsAt
                : now
            ).toISOString()
        };
    }
});

/** Repair only drifted children, retaining the domain service's transactional checks. */
export const adminRealignAgreementChildrenRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/realign-children',
    tags: ['Billing'],
    summary: 'Realign agreement children',
    description: 'Restores child state from the payer and clears drift marks.',
    successStatusCode: 200,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid() },
    responseSchema: z.strictObject({
        realigned: z.array(
            z.strictObject({
                childId: z.uuid(),
                from: AdminSubscriptionStatusSchema,
                to: AdminSubscriptionStatusSchema
            })
        )
    }),
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const result = await realignAgreementChildren(
            { actor, agreementId, now: getClock().clock.now() },
            { coverageNotices: getCoverageNotices() }
        ).catch(mapAgreementQueryError);
        audit({ actorId: actor.id, agreementId, action: 'realign' });
        return result;
    }
});
