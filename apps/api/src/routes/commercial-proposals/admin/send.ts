/**
 * `POST /{id}/versions/{number}/send` of the commercial proposals (HOS-3319).
 * The route only wires: the logic lives in the service. Every send result is a
 * 200, a refusal of the provider included: the panel shows it in the dialog and
 * the row stays in the history.
 *
 * @module routes/commercial-proposals/admin/send
 */

import {
    CommercialProposalSendInputSchema,
    CommercialProposalSendResultSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';
import { auditProposalMutation } from './audit';

/** POST /{id}/versions/{number}/send: emails the stored PDF to one address. */
export const adminSendProposalRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions/{number}/send',
    summary: 'Send a commercial proposal by email (admin)',
    description:
        'Emails the stored PDF of the latest issued version to one address. Answers 200 with the send result, also when the provider refuses it. A repeated idempotency key returns the stored result.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: {
        id: z.string().uuid(),
        // `version_number` is int4: an out-of-range number is a 400, not an overflow.
        number: z.coerce.number().int().positive().max(2147483647)
    },
    requestBody: CommercialProposalSendInputSchema,
    responseSchema: CommercialProposalSendResultSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const versionNumber = Number(params.number);
        const sent = unwrapProposalResult(
            await getCommercialProposalService().send({
                actor,
                id,
                versionNumber,
                ...CommercialProposalSendInputSchema.parse(body)
            })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: id,
            action: 'update',
            operation: 'send',
            versionNumber
        });
        return sent;
    },
    options: { customRateLimit: { requests: 10, windowMs: 60_000 } }
});
