/**
 * `PUT /{id}/linked-user` of the commercial proposals (HOS-3298). The route only
 * wires: the logic lives in the service. The audit carries only the operation,
 * never the account id or email.
 *
 * @module routes/commercial-proposals/admin/linked-user
 */

import { CommercialProposalLinkedUserInputSchema, PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';
import { auditProposalMutation } from './audit';

/** What linking returns: ids and numbers only. */
const linkedUserResponseSchema = z
    .object({
        id: z.string().uuid(),
        number: z.number().int().positive()
    })
    .strict();

/** PUT /{id}/linked-user: link or unlink an account. */
export const adminSetProposalLinkedUserRoute = createAdminRoute({
    method: 'put',
    path: '/{id}/linked-user',
    summary: 'Link or unlink an account to a commercial proposal (admin)',
    description: 'Stores only the account id, or null to unlink. Never creates an account.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: { id: z.string().uuid() },
    requestBody: CommercialProposalLinkedUserInputSchema,
    responseSchema: linkedUserResponseSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const input = CommercialProposalLinkedUserInputSchema.parse(body);
        const linked = unwrapProposalResult(
            await getCommercialProposalService().setLinkedUser({
                actor,
                id: params.id as string,
                ...input
            })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: linked.id,
            action: 'update',
            operation: input.userId === null ? 'unlink_user' : 'link_user'
        });
        return linked;
    }
});
