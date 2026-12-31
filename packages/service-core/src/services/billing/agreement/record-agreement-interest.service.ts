import { agreementResponseStates, eq } from '@repo/db';
import { AgreementInterestRequestSchema } from '@repo/schemas';
import {
    type AgreementResponseActor,
    type AgreementResponsePorts,
    assertAgreementResponseActor,
    enqueueAgreementCustomerResponse,
    prepareAgreementResponse,
    withAgreementResponse
} from './agreement-customer-response';

/** Record informational interest once per offered version, without changing existing titles. */
export async function recordAgreementInterest(
    input: {
        readonly agreementId: string;
        readonly actor: AgreementResponseActor;
        readonly request: unknown;
    },
    ports: AgreementResponsePorts
): Promise<{ readonly recorded: true }> {
    assertAgreementResponseActor(input.actor);
    const request = AgreementInterestRequestSchema.parse(input.request);
    return withAgreementResponse(
        { ...input, versionId: request.versionId },
        async ({ tx, terms }) => {
            await prepareAgreementResponse({ tx, terms, now: ports.now() });
            const [state] = await tx
                .select()
                .from(agreementResponseStates)
                .where(eq(agreementResponseStates.agreementVersionId, request.versionId));
            if (state?.interestedAt) return { recorded: true };
            await tx
                .update(agreementResponseStates)
                .set({ interestedAt: ports.now(), interestActorId: input.actor.userId })
                .where(eq(agreementResponseStates.agreementVersionId, request.versionId));
            await enqueueAgreementCustomerResponse(
                {
                    tx,
                    agreementId: terms.agreement.id,
                    versionId: request.versionId,
                    createdBy: terms.agreement.createdBy,
                    tradeName: terms.agreement.tradeName,
                    occurrenceId: request.versionId,
                    kind: 'interest-recorded'
                },
                ports
            );
            return { recorded: true };
        }
    );
}
