import {
    AgreementContinuationPreviewQuerySchema,
    AgreementContinuationPreviewSchema,
    PermissionEnum
} from '@repo/schemas';
import { readAgreementContinuationPreview } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createProtectedRoute } from '../../../utils/route-factory';

/** What the owner gives up by continuing without the agreement. Reads only (AC-19.6). */
export const protectedAgreementContinuationPreviewRoute = createProtectedRoute({
    method: 'get',
    path: '/{agreementId}/continuation-preview',
    summary: 'Preview continuing without an agreement',
    description: 'Lists the offered content and the certain consequences of leaving it.',
    tags: ['Billing agreements'],
    requiredPermissions: [PermissionEnum.BILLING_VIEW_OWN],
    emailUnverifiedOperation: 'READ_OWN',
    requestParams: { agreementId: z.string().uuid() },
    requestQuery: AgreementContinuationPreviewQuerySchema.shape,
    responseSchema: AgreementContinuationPreviewSchema,
    handler: async (ctx, params, _body, query) =>
        readAgreementContinuationPreview({
            userId: getActorFromContext(ctx).id,
            agreementId: params.agreementId as string,
            versionId: (query as { versionId: string }).versionId,
            now: getClock().clock.now()
        })
});
