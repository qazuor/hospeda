/**
 * `POST /{id}/versions/{number}/email-preview` of the commercial proposals
 * (HOS-3317). The route only wires: the logic lives in the service. It renders
 * the exact HTML a recipient would get, without sending or writing anything.
 *
 * @module routes/commercial-proposals/admin/email-preview
 */

import {
    CommercialProposalEmailPreviewInputSchema,
    CommercialProposalEmailPreviewResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';

/** POST /{id}/versions/{number}/email-preview: the HTML of the email. */
export const adminPreviewProposalEmailRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/versions/{number}/email-preview',
    summary: 'Preview a commercial proposal email (admin)',
    description:
        'Renders the subject and TipTap body with the real layout in the version language. Sends and writes nothing.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: {
        id: z.string().uuid(),
        // `version_number` is int4: reject an out-of-range number as 400 shape
        // instead of letting Postgres overflow it into a 500 (HOS-3293).
        number: z.coerce.number().int().positive().max(2147483647)
    },
    requestBody: CommercialProposalEmailPreviewInputSchema,
    responseSchema: CommercialProposalEmailPreviewResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        ctx.header('Cache-Control', 'no-store');
        return unwrapProposalResult(
            await getCommercialProposalService().previewEmail({
                actor: getActorFromContext(ctx),
                id: params.id as string,
                versionNumber: Number(params.number),
                ...CommercialProposalEmailPreviewInputSchema.parse(body)
            })
        );
    }
});
