/**
 * `GET /{id}/versions/{number}/pdf` of the commercial proposals (HOS-3293). The
 * route only wires: the service hands the bytes out through a closure and this
 * route builds the file name and the `private, no-store` response.
 *
 * @module routes/commercial-proposals/admin/pdf
 */

import { PermissionEnum } from '@repo/schemas';
import { buildProposalFileName } from '../../../services/commercial-proposal/proposal-file-name';
import { buildProposalPdfResponse } from '../../../services/commercial-proposal/proposal-response';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getCommercialProposalService, unwrapProposalResult } from '../_singletons';

/** GET /{id}/versions/{number}/pdf: the stored PDF, or a watermarked draft. */
export const adminGetProposalPdfRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/versions/{number}/pdf',
    summary: 'Download or preview a commercial proposal PDF (admin)',
    description:
        'Returns the stored PDF of an issued version, or a watermarked preview of a draft.',
    tags: ['Commercial proposals'],
    requiredPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    requestParams: {
        id: z.string().uuid(),
        number: z.coerce.number().int().positive()
    },
    // Never used: the handler always returns a raw `Response`.
    responseSchema: z.null(),
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const pdf = unwrapProposalResult(
            await getCommercialProposalService().getVersionPdf({
                actor,
                id: params.id as string,
                versionNumber: Number(params.number)
            })
        );
        return buildProposalPdfResponse({
            bytes: pdf.bytes,
            fileName: buildProposalFileName({
                locale: pdf.locale,
                number: pdf.number,
                versionNumber: pdf.versionNumber
            })
        });
    },
    options: {
        // A draft preview renders a PDF.
        customRateLimit: { requests: 20, windowMs: 60_000 }
    }
});
