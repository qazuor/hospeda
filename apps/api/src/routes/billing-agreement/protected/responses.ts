import { AgreementAdjustmentRequestSchema, AgreementAdjustmentResponseSchema } from '@repo/schemas';
import { requestAgreementAdjustment } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { buildAgreementResponsePorts } from '../response-ports';

/** Receipts that answered a completed request again, so they are not a creation. */
const replayedReceipts = new WeakSet<object>();

/** Submit an adjustment as the genuine owner; a completed replay returns the original receipt. */
export const protectedAgreementAdjustmentRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{agreementId}/adjustment-requests',
    summary: 'Request an agreement adjustment',
    description: 'Records a version-local request and notifies the team.',
    tags: ['Billing agreements'],
    requestParams: { agreementId: z.string().uuid() },
    requestBody: AgreementAdjustmentRequestSchema,
    responseSchema: AgreementAdjustmentResponseSchema,
    successStatusCode: (receipt) => (replayedReceipts.has(receipt as object) ? 200 : 201),
    handler: async (ctx, params, body) => {
        const result = await requestAgreementAdjustment(
            {
                agreementId: params.agreementId as string,
                actor: {
                    userId: getActorFromContext(ctx).id,
                    impersonated: Boolean(ctx.get('actAs'))
                },
                request: body
            },
            buildAgreementResponsePorts()
        );
        const receipt = { requestId: result.requestId, createdAt: result.createdAt };
        if (result.replay) replayedReceipts.add(receipt);
        return receipt;
    }
});
