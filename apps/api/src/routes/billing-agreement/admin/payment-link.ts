import { PermissionEnum } from '@repo/schemas';
import { issueAgreementLink, revokeAgreementLinksByStaff } from '@repo/service-core';
import { z } from 'zod';
import { readAgreementForStaff } from '../../../services/billing-agreement/agreement-customers.js';
import { getActorFromContext } from '../../../utils/actor.js';
import { AuditEventType, auditLog } from '../../../utils/audit-logger.js';
import { getClock } from '../../../utils/clock.js';
import { env } from '../../../utils/env.js';
import { createAdminRoute } from '../../../utils/route-factory.js';

/** Records the act only, never the response URL or token. */
function auditLink(input: {
    readonly actorId: string;
    readonly agreementId: string;
    readonly operation: 'issue-link' | 'revoke-link';
}) {
    auditLog({
        auditEvent: AuditEventType.BILLING_MUTATION,
        actorId: input.actorId,
        action: 'update',
        resourceType: 'agreement',
        resourceId: input.agreementId,
        metadata: { administrativeAction: 'ACC_28', operation: input.operation }
    });
}

/** Returns the full authorization URL once, with the requested or account locale. */
export const adminIssueAgreementLinkRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/payment-link',
    successStatusCode: 201,
    tags: ['Billing'],
    summary: 'Issue an agreement payment link',
    description: 'Regenerates the link of the offered version.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.string().uuid() },
    requestBody: z.strictObject({ locale: z.enum(['es', 'en', 'pt']).optional() }),
    responseSchema: z.strictObject({
        url: z.string().url(),
        expiresAt: z.string().datetime(),
        locale: z.enum(['es', 'en', 'pt'])
    }),
    handler: async (ctx, params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        await readAgreementForStaff({ actor, agreementId });
        const result = await issueAgreementLink({
            actor,
            agreementId,
            locale: body.locale as 'es' | 'en' | 'pt' | undefined,
            now: getClock().clock.now(),
            siteUrl: env.HOSPEDA_SITE_URL
        });
        auditLink({ actorId: actor.id, agreementId, operation: 'issue-link' });
        return { ...result, expiresAt: result.expiresAt.toISOString() };
    }
});

/** Revokes all outstanding links idempotently, without changing the payer. */
export const adminRevokeAgreementLinkRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}/payment-link',
    tags: ['Billing'],
    summary: 'Revoke agreement payment links',
    description: 'Revokes open and consumed links of the offered version.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.string().uuid() },
    responseSchema: z.strictObject({}),
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        await readAgreementForStaff({ actor, agreementId });
        await revokeAgreementLinksByStaff({ actor, agreementId, now: getClock().clock.now() });
        auditLink({ actorId: actor.id, agreementId, operation: 'revoke-link' });
        return undefined;
    }
});
