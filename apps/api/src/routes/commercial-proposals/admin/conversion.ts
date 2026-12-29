/**
 * `GET /{id}/conversion` of the commercial proposals (HOS-3328): what an
 * accepted proposal prefills the agreement wizard with. It only reads.
 *
 * @module routes/commercial-proposals/admin/conversion
 */

import { CommercialProposalConversionSchema, PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';

/** The accepted version as wizard data. It holds personal data: never cached. */
export const adminGetProposalConversionRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/conversion',
    summary: 'Get the agreement data of an accepted proposal (admin)',
    description:
        'The customer, lines, items and price of the accepted version, with informative problems. Creates nothing.',
    tags: ['Commercial proposals'],
    // Every one of them: it needs both modules (AC-6.6).
    requiredPermissions: [
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ],
    requestParams: { id: z.string().uuid() },
    responseSchema: CommercialProposalConversionSchema,
    handler: async (ctx, params) => {
        const conversion = unwrapProposalResult(
            await getCommercialProposalService().getConversion({
                actor: getActorFromContext(ctx),
                id: params.id as string
            })
        );
        ctx.header('Cache-Control', 'private, no-store');
        return conversion;
    }
});
