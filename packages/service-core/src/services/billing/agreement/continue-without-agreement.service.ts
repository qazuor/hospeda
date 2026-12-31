/**
 * "Continue without an agreement" (HOS-4546, AC-19.7 to AC-19.9): the owner closes their own
 * unanswered offer through the AC-8.6 closure. The provider is read before the transaction and told
 * to cancel after its commit; an authorization that may still charge is never reported closed.
 *
 * @module services/billing/agreement/continue-without-agreement.service
 */
import { agreementResponseStates, agreements, and, type DrizzleClient, eq, getDb } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import {
    type AgreementResponseActor,
    type AgreementResponsePorts,
    assertAgreementResponseActor,
    enqueueAgreementCustomerResponse,
    withAgreementResponse
} from './agreement-customer-response.ts';
import { agreementNotFound, agreementVersionNotOffered } from './agreement-errors.ts';
import {
    type AgreementExitPorts,
    type AgreementExitStatus,
    assertNoUnresolvedAgreementPayment,
    finishAgreementExit,
    recordAgreementExit
} from './agreement-exit.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { prepareOfferedPayerClosure } from './close-offered-manual-payer.ts';
import type { OfferOwnerActor } from './offer-closure-actor.ts';
import { readLiveVersionPayer, readOfferedVersion } from './read-offered-version.ts';
import { closeOfferedAgreementInTx } from './withdraw-agreement.service.ts';

/** Ports: the closure's provider half and the staff notice recipients. */
export type ContinueWithoutAgreementPorts = AgreementExitPorts &
    Pick<AgreementResponsePorts, 'recipients'>;

/** Whether this version already carries an exit intent. */
async function hasExit(tx: DrizzleClient, versionId: string): Promise<boolean> {
    const [state] = await tx
        .select({ requestedAt: agreementResponseStates.exitRequestedAt })
        .from(agreementResponseStates)
        .where(eq(agreementResponseStates.agreementVersionId, versionId));
    return Boolean(state?.requestedAt);
}

/** A failed provider read is never a success and never leaks the provider's error. */
function providerUnavailable(error: unknown): never {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(
        ServiceErrorCode.SERVICE_UNAVAILABLE,
        'The payment provider could not be read; nothing was changed'
    );
}

/** The unlocked half: ownership, replay, and what the provider says about the pending payer. */
async function prepareExit(
    input: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly owner: OfferOwnerActor;
    },
    ports: ContinueWithoutAgreementPorts
) {
    const { agreementId, versionId, owner } = input;
    const tx = getDb();
    const [owned] = await tx
        .select({ id: agreements.id })
        .from(agreements)
        .where(and(eq(agreements.id, agreementId), eq(agreements.customerUserId, owner.id)));
    if (!owned) throw agreementNotFound();
    const { offered, versions } = await readOfferedVersion({ tx, agreementId });
    if (!versions.some((version) => version.id === versionId)) throw agreementVersionNotOffered();
    if (await hasExit(tx, versionId)) return { replay: true as const };
    if (offered?.id !== versionId || offered.changeKind !== 'INITIAL')
        throw agreementVersionNotOffered();
    const payer = await readLiveVersionPayer({ tx, versionId });
    if (!payer) return { replay: false as const, payer: null, plan: null };
    await assertNoUnresolvedAgreementPayment({ tx, payerSubscriptionId: payer.id });
    const plan = await prepareOfferedPayerClosure({ payer, actor: owner }, ports).catch(
        providerUnavailable
    );
    return { replay: false as const, payer, plan };
}

/**
 * Close the owner's own offer and let them go on without it.
 *
 * @param input.actor - The genuine owner session; impersonation is refused
 * @param input.request - The offered version, the request id and the explicit confirmation
 * @param ports - Provider, clock, cancellation notice and staff recipients
 * @returns `WITHDRAWN` only once nothing can charge; `CLOSING` while a cancellation is pending
 * @throws {ServiceError} 400 without confirmation; 401/403 session; 404 foreign or unknown; 409
 *   stale version, `AGREEMENT_PAYER_AUTHORIZING`, `PREVIOUS_ATTEMPT_IN_PROGRESS` or
 *   `AGREEMENT_PAYMENT_UNRESOLVED`; 503 when the provider cannot be read. Nothing is written
 */
export async function continueWithoutAgreement(
    input: {
        readonly agreementId: string;
        readonly actor: AgreementResponseActor;
        readonly request: {
            readonly versionId: string;
            readonly requestId: string;
            readonly confirmed: boolean;
        };
    },
    ports: ContinueWithoutAgreementPorts
): Promise<{ readonly status: AgreementExitStatus }> {
    assertAgreementResponseActor(input.actor);
    const { agreementId } = input;
    const { versionId, requestId, confirmed } = input.request;
    if (confirmed !== true)
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Confirmation is required');
    const customerUserId = input.actor.userId;
    const owner: OfferOwnerActor = { id: customerUserId, offerOwner: true };
    const prepared = await prepareExit({ agreementId, versionId, owner }, ports);
    const finish = () => finishAgreementExit({ agreementId, versionId, customerUserId }, ports);
    if (prepared.replay) return { status: await finish() };

    const closure = await withAgreementResponse(
        { agreementId, versionId, actor: input.actor },
        async ({ tx, terms }) => {
            // A duplicate confirmation waited on the customer lock: one withdrawal, one notice.
            if (await hasExit(tx, versionId)) return null;
            const scopeLock = await lockAgreementScope({ tx, agreementId });
            const { offered } = await readOfferedVersion({ tx, agreementId });
            if (offered?.id !== versionId) throw agreementVersionNotOffered();
            const now = ports.clock.now();
            const closed = await closeOfferedAgreementInTx(
                {
                    tx,
                    scopeLock,
                    versionId,
                    closing: prepared.plan ? { plan: prepared.plan, actor: owner } : null,
                    endReason: 'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT',
                    now
                },
                ports
            );
            // Checked once the closure holds the payer row: a payment committed while it waited
            // is seen, and the refusal rolls everything back.
            if (prepared.payer)
                await assertNoUnresolvedAgreementPayment({
                    tx,
                    payerSubscriptionId: prepared.payer.id
                });
            await recordAgreementExit({
                tx,
                versionId,
                requestId,
                payerSubscriptionId: prepared.payer?.id ?? null,
                kind: 'CUSTOMER',
                now
            });
            await enqueueAgreementCustomerResponse(
                {
                    tx,
                    agreementId,
                    versionId,
                    createdBy: terms.agreement.createdBy,
                    tradeName: terms.agreement.tradeName,
                    occurrenceId: versionId,
                    kind: 'customer-withdrew'
                },
                ports
            );
            return { closed };
        }
    );
    await closure?.closed?.afterCommit();
    return { status: await finish() };
}
