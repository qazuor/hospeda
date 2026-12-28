/**
 * Draft routes of the commercial proposals (HOS-3292): create, save, discard.
 * Each audits after the service committed.
 *
 * @module routes/commercial-proposals/admin/drafts
 */

import {
    CommercialProposalCreateInputSchema,
    CommercialProposalDraftDiscardedSchema,
    CommercialProposalDraftSavedSchema,
    CommercialProposalDraftUpdateInputSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';
import { auditProposalMutation } from './audit';

const idParams = { id: z.string().uuid() };

/** POST /: a new proposal with its first draft. */
export const adminCreateProposalRoute = createAdminRoute({
    method: 'post',
    path: '/',
    summary: 'Create a commercial proposal (admin)',
    description: 'Creates a proposal with version 1 as a draft, optionally linked to an account.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestBody: CommercialProposalCreateInputSchema,
    responseSchema: CommercialProposalDraftSavedSchema,
    successStatusCode: 201,
    handler: async (ctx, _params, body) => {
        const actor = getActorFromContext(ctx);
        const saved = unwrapProposalResult(
            await getCommercialProposalService().create({
                actor,
                ...CommercialProposalCreateInputSchema.parse(body)
            })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: saved.id,
            action: 'create',
            operation: 'create',
            versionNumber: saved.versionNumber
        });
        return saved;
    }
});

/** PUT /{id}/draft: replaces the draft. */
export const adminSaveProposalDraftRoute = createAdminRoute({
    method: 'put',
    path: '/{id}/draft',
    summary: 'Save a proposal draft (admin)',
    description:
        'Replaces the draft, unless it changed since `expectedUpdatedAt`. Returns the new date.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: idParams,
    requestBody: CommercialProposalDraftUpdateInputSchema,
    responseSchema: CommercialProposalDraftSavedSchema,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const saved = unwrapProposalResult(
            await getCommercialProposalService().saveDraft({
                actor,
                id: params.id as string,
                ...CommercialProposalDraftUpdateInputSchema.parse(body)
            })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: saved.id,
            action: 'update',
            operation: 'save_draft',
            versionNumber: saved.versionNumber
        });
        return saved;
    }
});

/** DELETE /{id}/draft: discards the draft. */
export const adminDiscardProposalDraftRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}/draft',
    summary: 'Discard a proposal draft (admin)',
    description: 'Deletes the draft, and the proposal when nothing was ever issued.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: idParams,
    responseSchema: CommercialProposalDraftDiscardedSchema,
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const { proposalDeleted, versionNumber } = unwrapProposalResult(
            await getCommercialProposalService().discardDraft({ actor, id })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: id,
            action: 'delete',
            operation: 'discard_draft',
            versionNumber
        });
        return { proposalDeleted };
    }
});
