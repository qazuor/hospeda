import { AgreementInterestRequestSchema, AgreementInterestResponseSchema } from '@repo/schemas';
import { recordAgreementInterest } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { buildAgreementResponsePorts } from '../response-ports';

/** Record interest without authorizing, charging or scheduling an existing plan's cancellation. */
export const protectedAgreementInterestRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{agreementId}/interest',
    summary: 'Record agreement interest',
    description: 'Notifies the team once per offered version.',
    tags: ['Billing agreements'],
    requestParams: { agreementId: z.string().uuid() },
    requestBody: AgreementInterestRequestSchema,
    responseSchema: AgreementInterestResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) =>
        recordAgreementInterest(
            {
                agreementId: params.agreementId as string,
                actor: {
                    userId: getActorFromContext(ctx).id,
                    impersonated: Boolean(ctx.get('actAs'))
                },
                request: body
            },
            buildAgreementResponsePorts()
        )
});
