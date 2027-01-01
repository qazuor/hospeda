import {
    AccountAccessEmailSchema,
    AgreementClaimLinkResponseSchema,
    AgreementCustomerLookupResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { mapAgreementQueryError } from '@repo/service-core';
import { z } from 'zod';
import {
    lookupAgreementCustomer,
    resendAgreementCustomerClaim
} from '../../../services/billing-agreement/agreement-customers.js';
import { getActorFromContext } from '../../../utils/actor.js';
import { AuditEventType, auditLog } from '../../../utils/audit-logger.js';
import { getClock } from '../../../utils/clock.js';
import { createAdminRoute } from '../../../utils/route-factory.js';

/** Email travels only in the body; lookup leaves no audit mutation. */
export const adminLookupAgreementCustomerRoute = createAdminRoute({
    method: 'post',
    path: '/customers/lookup',
    successStatusCode: 200,
    tags: ['Billing'],
    summary: 'Look up an agreement customer',
    description: 'Finds account availability without changing it.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestBody: z.strictObject({ email: AccountAccessEmailSchema }),
    responseSchema: AgreementCustomerLookupResponseSchema,
    handler: async (ctx, _params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        return lookupAgreementCustomer({
            email: AccountAccessEmailSchema.parse(body.email),
            now: getClock().clock.now()
        }).catch(mapAgreementQueryError);
    }
});

/** Resends the claim invitation under the account service's quiet-period policy. */
export const adminAgreementCustomerClaimRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/customer/claim-link',
    successStatusCode: 202,
    tags: ['Billing'],
    summary: 'Send account activation link',
    description: 'Sends the customer claim invitation at most once per quiet period.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.string().uuid() },
    responseSchema: AgreementClaimLinkResponseSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const agreementId = params.id as string;
        const result = await resendAgreementCustomerClaim({
            actor,
            agreementId,
            now: getClock().clock.now()
        }).catch(mapAgreementQueryError);
        auditLog({
            auditEvent: AuditEventType.BILLING_MUTATION,
            actorId: actor.id,
            action: 'update',
            resourceType: 'agreement',
            resourceId: agreementId,
            metadata: { administrativeAction: 'ACC_28', operation: 'claim-link' }
        });
        return result;
    }
});
