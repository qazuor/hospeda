/**
 * `POST /{id}/issue` of the commercial proposals (HOS-3293). The route only
 * wires: the logic lives in the service. It audits with the version number.
 *
 * @module routes/commercial-proposals/admin/issue
 */

import { CommercialProposalIssueInputSchema, PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';
import { auditProposalMutation } from './audit';

/** What issuing returns: ids and numbers only, nothing personal. */
const issueResponseSchema = z
    .object({
        id: z.string().uuid(),
        number: z.number().int().positive(),
        versionNumber: z.number().int().positive()
    })
    .strict();

/** POST /{id}/issue: freezes the draft and stores its PDF. */
export const adminIssueProposalRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/issue',
    summary: 'Issue a commercial proposal (admin)',
    description: 'Freezes the draft as an issued version and stores its PDF in one transaction.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: { id: z.string().uuid() },
    requestBody: CommercialProposalIssueInputSchema,
    responseSchema: issueResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const issued = unwrapProposalResult(
            await getCommercialProposalService().issue({
                actor,
                id: params.id as string,
                ...CommercialProposalIssueInputSchema.parse(body)
            })
        );
        auditProposalMutation({
            actorId: actor.id,
            proposalId: issued.id,
            action: 'update',
            operation: 'issue',
            versionNumber: issued.versionNumber
        });
        return issued;
    },
    options: {
        // Issuing renders a PDF: dearer than a JSON read.
        customRateLimit: { requests: 20, windowMs: 60_000 }
    }
});
