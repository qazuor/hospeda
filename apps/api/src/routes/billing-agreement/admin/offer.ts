import {
    AdminAgreementEligibilityResponseSchema,
    AdminAgreementPreviewResponseSchema,
    AgreementCreateRequestSchema,
    PermissionEnum
} from '@repo/schemas';
import {
    assertCanConvertProposals,
    createAgreementOffer,
    mapAgreementQueryError,
    previewAgreementOffer
} from '@repo/service-core';
import { z } from 'zod';
import { buildAgreementOfferPorts } from '../../../services/agreement-offer/agreement-offer-ports.js';
import { readAgreementCustomerEligibility } from '../../../services/billing-agreement/read-customer-eligibility.js';
import { getActorFromContext } from '../../../utils/actor.js';
import { AuditEventType, auditLog } from '../../../utils/audit-logger.js';
import { getClock } from '../../../utils/clock.js';
import { createAdminRoute } from '../../../utils/route-factory.js';
import { auditProposalMutation } from '../../commercial-proposals/admin/audit.js';

/** Lists all offer refusals without creating an account or an agreement. */
export const adminPreviewAgreementRoute = createAdminRoute({
    method: 'post',
    path: '/preview',
    tags: ['Billing'],
    successStatusCode: 200,
    summary: 'Preview an agreement offer',
    description: 'Lists all problems without writing.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestBody: AgreementCreateRequestSchema,
    responseSchema: AdminAgreementPreviewResponseSchema,
    handler: async (ctx, _params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        const {
            customer,
            tradeName: _tradeName,
            internalNotes: _internalNotes,
            proposalId: _proposalId,
            ...terms
        } = AgreementCreateRequestSchema.parse(body);
        return previewAgreementOffer({
            actor: getActorFromContext(ctx),
            customer,
            terms,
            now: getClock().clock.now()
        }).catch(mapAgreementQueryError);
    }
});

/** Offers immutable terms and creates a new customer's account in the same transaction. */
export const adminCreateAgreementRoute = createAdminRoute({
    method: 'post',
    path: '/',
    tags: ['Billing'],
    successStatusCode: 201,
    summary: 'Offer an agreement',
    description: 'Creates an agreement and its initial version.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    options: {
        middlewares: [
            async (ctx, next) => {
                const body: unknown = await ctx.req.json().catch(() => undefined);
                if (body !== null && typeof body === 'object' && 'proposalId' in body) {
                    assertCanConvertProposals(getActorFromContext(ctx));
                }
                await next();
            }
        ]
    },
    requestBody: AgreementCreateRequestSchema,
    responseSchema: z.strictObject({
        agreementId: z.string().uuid(),
        versionId: z.string().uuid()
    }),
    handler: async (ctx, _params, body) => {
        ctx.header('Cache-Control', 'private, no-store');
        const actor = getActorFromContext(ctx);
        const request = AgreementCreateRequestSchema.parse(body);
        const result = await createAgreementOffer(
            { actor, request },
            buildAgreementOfferPorts()
        ).catch(mapAgreementQueryError);
        auditLog({
            auditEvent: AuditEventType.BILLING_MUTATION,
            actorId: actor.id,
            action: 'create',
            resourceType: 'agreement',
            resourceId: result.agreementId,
            metadata: { administrativeAction: 'ACC_28', versionId: result.versionId }
        });
        if (request.proposalId)
            auditProposalMutation({
                actorId: actor.id,
                action: 'update',
                operation: 'convert',
                proposalId: request.proposalId
            });
        return result;
    }
});

/** Reads blockers across all verticals using CARD's offer-time exclusion. */
export const adminAgreementEligibilityRoute = createAdminRoute({
    method: 'get',
    path: '/customers/{userId}/eligibility',
    tags: ['Billing'],
    summary: 'Read agreement eligibility',
    description: 'Reads customer state and all vertical blockers.',
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { userId: z.string().uuid() },
    responseSchema: AdminAgreementEligibilityResponseSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        return readAgreementCustomerEligibility({
            userId: params.userId as string,
            actor: getActorFromContext(ctx)
        });
    }
});
