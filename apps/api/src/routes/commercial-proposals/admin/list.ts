/**
 * `GET /` of the commercial proposals (HOS-3295).
 *
 * @module routes/commercial-proposals/admin/list
 */

import {
    CommercialProposalAdminSearchSchema,
    CommercialProposalListItemSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';

/** Proposals, newest first. They hold personal data: never cached. */
export const adminListProposalsRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List commercial proposals (admin)',
    description: 'Paginated proposals, filtered by status or by name, company, email or number.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestQuery: CommercialProposalAdminSearchSchema.shape,
    responseSchema: CommercialProposalListItemSchema,
    handler: async (ctx, _params, _body, query) => {
        const filters = CommercialProposalAdminSearchSchema.parse(query ?? {});
        const { items, total, page, pageSize } = unwrapProposalResult(
            await getCommercialProposalService().list({
                actor: getActorFromContext(ctx),
                ...filters
            })
        );
        ctx.header('Cache-Control', 'private, no-store');
        return { items: [...items], pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});
