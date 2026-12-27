/**
 * `POST /{id}/outcome` and `DELETE /{id}/outcome` of the commercial proposals
 * (HOS-3294). The routes only wire: the logic lives in the service. The note of
 * the answer is never written to the audit metadata.
 *
 * @module routes/commercial-proposals/admin/outcome
 */

import { CommercialProposalOutcomeInputSchema, PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';
import { auditProposalMutation } from './audit';

const idParams = { id: z.string().uuid() };

/** What recording the answer returns: ids and numbers only. */
const outcomeResponseSchema = z
    .object({
        id: z.string().uuid(),
        number: z.number().int().positive(),
        versionNumber: z.number().int().positive()
    })
    .strict();

/** What undoing the answer returns. */
const undoResponseSchema = z
    .object({
        id: z.string().uuid(),
        number: z.number().int().positive()
    })
    .strict();

/** POST /{id}/outcome: records the customer's answer on the latest version. */
export const adminSetProposalOutcomeRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/outcome',
    summary: 'Record a commercial proposal answer (admin)',
    description: 'Marks the latest issued version accepted or rejected, with an optional note.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: idParams,
    requestBody: CommercialProposalOutcomeInputSchema,
    responseSchema: outcomeResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const input = CommercialProposalOutcomeInputSchema.parse(body);
        const result = unwrapProposalResult(
            await getCommercialProposalService().setOutcome({
                actor,
                id: params.id as string,
                ...input
            })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: result.id,
            action: 'update',
            operation: input.outcome === 'ACCEPTED' ? 'accept' : 'reject',
            versionNumber: result.versionNumber
        });
        return result;
    }
});

/** DELETE /{id}/outcome: undoes the recorded answer. */
export const adminClearProposalOutcomeRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}/outcome',
    summary: 'Undo a commercial proposal answer (admin)',
    description: 'Clears the recorded answer; the version returns to its date-derived status.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: idParams,
    responseSchema: undoResponseSchema,
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const result = unwrapProposalResult(
            await getCommercialProposalService().clearOutcome({ actor, id })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: result.id,
            action: 'update',
            operation: 'undo_outcome',
            versionNumber: result.versionNumber
        });
        return { id: result.id, number: result.number };
    }
});
