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
        // `version_number` is int4: reject an out-of-range number as 400 shape
        // instead of letting Postgres overflow it into a 500 (HOS-3293).
        number: z.coerce.number().int().positive().max(2147483647)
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
        // Another origin (the admin) can only read the file name when it is exposed. On the
        // context, because the CORS headers replace the ones of a raw `Response`.
        ctx.header('Access-Control-Expose-Headers', 'Content-Disposition', { append: true });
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
