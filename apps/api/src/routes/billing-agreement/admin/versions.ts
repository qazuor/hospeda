import {
    AdminAgreementPreviewResponseSchema,
    AgreementVersionPublicationResponseSchema,
    AgreementVersionPublishRequestSchema,
    AgreementVersionTermsSchema,
    PermissionEnum
} from '@repo/schemas';
import {
    mapAgreementQueryError,
    previewAgreementVersion,
    publishAgreementVersion
} from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor.js';
import { AuditEventType, auditLog } from '../../../utils/audit-logger.js';
import { getClock } from '../../../utils/clock.js';
import { createAdminRoute } from '../../../utils/route-factory.js';
import { buildSelfCancellationPorts } from '../../billing-subscription/cancellation-ports.js';

/** Preview a replacement using the same domain checks as publication, without writes. */
export const adminPreviewAgreementVersionRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions/preview',
    tags: ['Billing'],
    summary: 'Preview replacement agreement terms',
    description: 'Lists replacement problems and warnings for the current offer.',
    successStatusCode: 200,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid() },
    requestBody: AgreementVersionTermsSchema,
    responseSchema: AdminAgreementPreviewResponseSchema,
    handler: async (ctx, params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        return previewAgreementVersion({
            actor: getActorFromContext(ctx),
            agreementId: params.id as string,
            terms: AgreementVersionTermsSchema.parse(body),
            now: getClock().clock.now()
        }).catch(mapAgreementQueryError);
    }
});

/** Publish a replacement or decrease; uncertain provider outcomes remain accepted and applying. */
export const adminPublishAgreementVersionRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions',
    tags: ['Billing'],
    summary: 'Publish agreement terms',
    description: 'Replaces a pending offer or decreases the price of an active agreement.',
    successStatusCode: (result) =>
        AgreementVersionPublicationResponseSchema.parse(result).applied ? 201 : 202,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.uuid() },
    requestBody: AgreementVersionPublishRequestSchema,
    responseSchema: AgreementVersionPublicationResponseSchema,
    handler: async (ctx, params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const { replacingVersionId, ...terms } = AgreementVersionPublishRequestSchema.parse(body);
        const { httpStatus: _httpStatus, ...result } = await publishAgreementVersion(
            { actor, agreementId, terms, replacingVersionId },
            buildSelfCancellationPorts()
        ).catch(mapAgreementQueryError);
        auditLog({
            auditEvent: AuditEventType.BILLING_MUTATION,
            actorId: actor.id,
            action: 'create',
            resourceType: 'agreement',
            resourceId: agreementId,
            metadata: { administrativeAction: 'ACC_28', versionId: result.versionId }
        });
        return result;
    }
});
