/**
 * `POST /{id}/versions` of the commercial proposals (HOS-3294). The route only
 * wires: the logic lives in the service. It opens the next version as a draft
 * copy of the latest issued one, and audits the operation and version number.
 *
 * @module routes/commercial-proposals/admin/versions
 */

import { PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';
import { auditProposalMutation } from './audit';

/** What opening a version returns: the next number and the draft's date. */
const versionResponseSchema = z
    .object({
        versionNumber: z.number().int().positive(),
        updatedAt: z.coerce.date()
    })
    .strict();

/** POST /{id}/versions: opens the next version as a draft copy. */
export const adminCreateProposalVersionRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions',
    summary: 'Open a new version of a commercial proposal (admin)',
    description: 'Copies the latest issued version into a draft with the next number.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: { id: z.string().uuid() },
    responseSchema: versionResponseSchema,
    successStatusCode: 201,
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const opened = unwrapProposalResult(
            await getCommercialProposalService().createVersion({ actor, id })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: id,
            action: 'update',
            operation: 'new_version',
            versionNumber: opened.versionNumber
        });
        return { versionNumber: opened.versionNumber, updatedAt: opened.updatedAt };
    }
});
