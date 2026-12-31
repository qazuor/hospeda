/**
 * Branch 0 of AC-8.6 and the one choice between it and the card branches: how the live payer of an
 * offer that staff withdraws or replaces closes.
 *
 * @module services/billing/agreement/close-offered-manual-payer
 */
import { agreementModel, type DrizzleClient, reconciliationInventoryModel } from '@repo/db';
import { abandonPendingAgreementPayer } from './abandon-pending-agreement-payer.ts';
import { agreementPayerAuthorizing } from './agreement-errors.ts';
import type { AgreementScopeLock } from './agreement-scope-lock.ts';
import {
    closeOfferedCardPayerInTx,
    type OfferedCardPayerClosure,
    type OfferedCardPayerClosurePlan,
    type OfferedCardPayerClosurePorts,
    prepareOfferedCardPayerClosure
} from './close-offered-card-payer.ts';
import { emitAgreementCoverageChanges } from './emit-agreement-coverage-changes.ts';
import {
    assertOfferClosureActor,
    isOfferOwner,
    type OfferClosureActor
} from './offer-closure-actor.ts';
import { readLiveVersionPayer } from './read-offered-version.ts';

/** How the payer of the offered version closes; decided by its payment method alone. */
export type OfferedPayerClosurePlan =
    | { readonly method: 'CARD'; readonly card: OfferedCardPayerClosurePlan }
    | { readonly method: 'MANUAL'; readonly payerSubscriptionId: string };

/**
 * Branch 0 (AC-8.6, AC-12.32): abandons a pending MANUAL payer and its children (S42, drifted
 * ones forced) and closes its open installment as `DECLARED_UNPAID`, all in the withdraw or
 * replace transaction. A MANUAL payer has nothing at the provider: no call and no cancellation
 * decision.
 *
 * A payer S3 abandoned meanwhile leaves nothing to close, unless the version has a newer one.
 *
 * @param input.tx - The act's transaction
 * @param input.scopeLock - Proof that it holds the agreement and its versions
 * @param input.payer - The `ACUERDO` payer of the offered version
 * @param input.actor - The staff member
 * @param input.now - The act's instant
 * @param ports - Where the returned after-commit work tells of coverage changes
 * @throws {ServiceError} 409 `AGREEMENT_PAYER_AUTHORIZING` when the payer is no longer pending;
 *   the caller must let it roll the transaction back
 */
export async function closeOfferedManualPayerInTx(
    input: {
        readonly tx: DrizzleClient;
        readonly scopeLock: AgreementScopeLock;
        readonly payer: { readonly id: string };
        readonly actor: OfferClosureActor;
        readonly now: Date;
    },
    ports: Pick<OfferedCardPayerClosurePorts, 'coverageNotices'> = {}
): Promise<OfferedCardPayerClosure> {
    const { tx, scopeLock, payer, actor, now } = input;
    const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
        subscriptionId: payer.id,
        tx
    });
    const subscription = locked?.subscription;
    const versionId = subscription?.agreementVersionId;
    const offer = versionId ? await agreementModel.findVersionWithLines({ versionId, tx }) : null;
    if (
        subscription?.class !== 'ACUERDO' ||
        subscription.paymentMethod !== 'MANUAL' ||
        !subscription.userId ||
        !versionId ||
        offer?.agreement.id !== scopeLock.agreementId
    )
        throw new Error('Agreement scope lock does not match payer');
    assertOfferClosureActor({ actor, customerUserId: subscription.userId });
    if (offer.version.status !== 'OFFERED' || offer.agreement.status !== 'OFFERED')
        throw agreementPayerAuthorizing();
    if (subscription.status === 'ABANDONED') {
        if (await readLiveVersionPayer({ tx, versionId })) throw agreementPayerAuthorizing();
        return { outcome: 'ALREADY_ABANDONED', afterCommit: async () => undefined };
    }
    if (subscription.status !== 'PENDING_AUTHORIZATION') throw agreementPayerAuthorizing();
    // The model closes the open installment with the payer, before the children.
    const { changedVerticals } = await abandonPendingAgreementPayer({
        tx,
        payer,
        ...(isOfferOwner(actor)
            ? { onMismatch: 'MARK' as const }
            : { onMismatch: 'FORCE' as const, actorId: actor.id }),
        now
    });
    const userId = subscription.userId;
    return {
        outcome: 'ABANDONED',
        afterCommit: () =>
            emitAgreementCoverageChanges(
                { userId, verticals: changedVerticals },
                ports.coverageNotices
            )
    };
}

/** The unlocked half for either method; only a CARD payer reads the provider. */
export async function prepareOfferedPayerClosure(
    input: {
        readonly payer: { readonly id: string; readonly paymentMethod: string | null };
        readonly actor: OfferClosureActor;
    },
    ports: Pick<OfferedCardPayerClosurePorts, 'provider' | 'clock'>
): Promise<OfferedPayerClosurePlan> {
    if (input.payer.paymentMethod === 'MANUAL')
        return { method: 'MANUAL', payerSubscriptionId: input.payer.id };
    return { method: 'CARD', card: await prepareOfferedCardPayerClosure(input, ports) };
}

/** The writing half for either method, in the act's transaction and before it closes the version. */
export async function closeOfferedPayerInTx(
    input: {
        readonly tx: DrizzleClient;
        readonly scopeLock: AgreementScopeLock;
        readonly plan: OfferedPayerClosurePlan;
        readonly actor: OfferClosureActor;
        readonly now: Date;
    },
    ports: OfferedCardPayerClosurePorts
): Promise<OfferedCardPayerClosure> {
    const { plan, ...act } = input;
    return plan.method === 'MANUAL'
        ? closeOfferedManualPayerInTx({ ...act, payer: { id: plan.payerSubscriptionId } }, ports)
        : closeOfferedCardPayerInTx({ ...act, plan: plan.card }, ports);
}
