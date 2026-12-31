import { agreementAdjustmentRequests, and, eq } from '@repo/db';
import { AgreementAdjustmentRequestSchema, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import {
    type AgreementResponseActor,
    type AgreementResponsePorts,
    assertAgreementResponseActor,
    enqueueAgreementCustomerResponse,
    prepareAgreementResponse,
    withAgreementResponse
} from './agreement-customer-response';

/** Persist one version-local adjustment and its staff notice, preserving completed replays. */
export async function requestAgreementAdjustment(
    input: {
        readonly agreementId: string;
        readonly actor: AgreementResponseActor;
        readonly request: unknown;
    },
    ports: AgreementResponsePorts
) {
    assertAgreementResponseActor(input.actor);
    const request = AgreementAdjustmentRequestSchema.parse(input.request);
    return withAgreementResponse(
        { ...input, versionId: request.versionId },
        async ({ tx, terms }) => {
            const [existing] = await tx
                .select()
                .from(agreementAdjustmentRequests)
                .where(
                    and(
                        eq(agreementAdjustmentRequests.versionId, request.versionId),
                        eq(agreementAdjustmentRequests.customerUserId, input.actor.userId),
                        eq(agreementAdjustmentRequests.requestId, request.requestId)
                    )
                );
            if (existing) {
                if (existing.message !== request.message)
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'Response conflict',
                        undefined,
                        'AGREEMENT_RESPONSE_CONFLICT'
                    );
                return {
                    replay: true,
                    requestId: existing.requestId,
                    createdAt: existing.createdAt.toISOString()
                };
            }
            const now = ports.now();
            await prepareAgreementResponse({ tx, terms, now });
            await tx
                .insert(agreementAdjustmentRequests)
                .values({ ...request, customerUserId: input.actor.userId, createdAt: now });
            await enqueueAgreementCustomerResponse(
                {
                    tx,
                    agreementId: terms.agreement.id,
                    versionId: request.versionId,
                    createdBy: terms.agreement.createdBy,
                    tradeName: terms.agreement.tradeName,
                    occurrenceId: request.requestId,
                    kind: 'adjustment-requested',
                    message: request.message
                },
                ports
            );
            return { replay: false, requestId: request.requestId, createdAt: now.toISOString() };
        }
    );
}
