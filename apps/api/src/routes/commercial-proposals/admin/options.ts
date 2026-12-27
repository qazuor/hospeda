/**
 * `GET /options` of the commercial proposals (HOS-3284).
 *
 * @module routes/commercial-proposals/admin/options
 */

import {
    CommercialProposalOptionsQuerySchema,
    CommercialProposalOptionsSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';

/** The quotable catalog, without any price. */
export const adminProposalOptionsRoute = createAdminRoute({
    method: 'get',
    path: '/options',
    summary: 'Commercial proposal options (admin)',
    description:
        'Verticals, plans, allowed keys and complements a proposal can quote, with names in the requested language, and the provider bounds for a card amount. No plan or add-on price.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestQuery: CommercialProposalOptionsQuerySchema.shape,
    responseSchema: CommercialProposalOptionsSchema,
    handler: async (ctx, _params, _body, query) =>
        unwrapProposalResult(
            await getCommercialProposalService().getOptions({
                actor: getActorFromContext(ctx),
                ...CommercialProposalOptionsQuerySchema.parse(query ?? {})
            })
        )
});
