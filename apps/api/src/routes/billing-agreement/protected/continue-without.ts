import {
    AgreementContinueWithoutRequestSchema,
    AgreementContinueWithoutResponseSchema
} from '@repo/schemas';
import { continueWithoutAgreement } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { getCoverageNotices } from '../../../utils/listing-access/coverage-notices';
import { createProtectedRoute } from '../../../utils/route-factory';
import { buildAuthorizeAgreementPorts } from '../authorize-ports';
import { buildAgreementResponsePorts } from '../response-ports';

/** The owner closes their own offer: 200 once nothing can charge, 202 while it is closing. */
export const protectedAgreementContinueWithoutRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{agreementId}/continue-without',
    summary: 'Continue without an agreement',
    description: 'Closes the unanswered offer and any pending payment attempt, at your request.',
    tags: ['Billing agreements'],
    requestParams: { agreementId: z.string().uuid() },
    requestBody: AgreementContinueWithoutRequestSchema,
    responseSchema: AgreementContinueWithoutResponseSchema,
    successStatusCode: (result) =>
        (result as { status: string }).status === 'CLOSING' ? 202 : 200,
    handler: async (ctx, params, body) =>
        continueWithoutAgreement(
            {
                agreementId: params.agreementId as string,
                actor: {
                    userId: getActorFromContext(ctx).id,
                    impersonated: Boolean(ctx.get('actAs'))
                },
                request: body as z.infer<typeof AgreementContinueWithoutRequestSchema>
            },
            {
                ...buildAuthorizeAgreementPorts(),
                ...buildAgreementResponsePorts(),
                coverageNotices: getCoverageNotices()
            }
        )
});
