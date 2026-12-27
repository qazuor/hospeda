/**
 * `GET /{id}` of the commercial proposals (HOS-3295). The one route with an id
 * that also answers for an erased proposal.
 *
 * @module routes/commercial-proposals/admin/detail
 */

import { CommercialProposalDetailSchema, PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';

/** One proposal. It holds personal data: never cached. */
export const adminProposalDetailRoute = createAdminRoute({
    method: 'get',
    path: '/{id}',
    summary: 'Get a commercial proposal (admin)',
    description: 'Versions, their emails and the catalog warnings of the open draft.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: { id: z.string().uuid() },
    responseSchema: CommercialProposalDetailSchema,
    handler: async (ctx, params) => {
        const detail = unwrapProposalResult(
            await getCommercialProposalService().getDetail({
                actor: getActorFromContext(ctx),
                id: params.id as string
            })
        );
        ctx.header('Cache-Control', 'private, no-store');
        return detail;
    }
});
