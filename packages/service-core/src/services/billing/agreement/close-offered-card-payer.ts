import { randomUUID } from 'node:crypto';
import type { Clock } from '@repo/billing-verticals-contract';
import {
    agreementModel,
    and,
    type DrizzleClient,
    eq,
    findPendingAttemptById,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    reconciliationInventoryModel,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import type { CoverageNotices } from '../payment/payment-ports';
import {
    type CancelOurAuthorizationInput,
    cancelOurAuthorization
} from '../reconciliation/cancel-our-authorization';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision';
import {
    previousAttemptInProgress,
    resolvePendingAttemptCancellability
} from '../subscription/resolve-live-commitment';
import type { BeforeCancelNotice } from '../subscription/start-subscription.service';
import { abandonPendingAgreementPayer } from './abandon-pending-agreement-payer.ts';
import { agreementPayerAuthorizing } from './agreement-errors.ts';
import type { AgreementScopeLock } from './agreement-scope-lock.ts';
import { emitAgreementCoverageChanges } from './emit-agreement-coverage-changes.ts';
import {
    assertOfferClosureActor,
    isOfferOwner,
    type OfferClosureActor,
    offerClosureAuditActor
} from './offer-closure-actor.ts';

const logger = createLogger('agreement-offer-closure');

/** What the unlocked reads observed; the writing transaction checks it again under its locks. */
interface ObservedAttempt {
    readonly providerId: string | null;
    readonly newestKey: string;
    readonly newestKeyCompletedAt: Date;
}

/** The payer of an offer that staff withdraws or replaces, and how its attempt closes. */
export type OfferedCardPayerClosurePlan = {
    readonly payerSubscriptionId: string;
    readonly customerUserId: string;
} & (
    | {
          /** The provider refused the creation for good: it holds nothing (AC-8.6, branch 2). */
          readonly kind: 'LOCAL_ONLY';
          readonly observed: ObservedAttempt;
      }
    | {
          /** The provider holds a preapproval nobody authorized (AC-8.6, branch 3). */
          readonly kind: 'CANCEL_AT_PROVIDER';
          readonly observed: ObservedAttempt;
          readonly authorizationId: string;
          readonly prior: NonNullable<CancelOurAuthorizationInput['prior']>;
      }
    /** The attempt closed between the caller's read and this one. */
    | { readonly kind: 'ALREADY_ABANDONED' }
);

/** Ports of the closure: the provider half runs only after the caller's commit. */
export interface OfferedCardPayerClosurePorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly coverageNotices?: CoverageNotices;
}

/** What {@link closeOfferedCardPayerInTx} did, and what is left once its transaction commits. */
export interface OfferedCardPayerClosure {
    readonly outcome: 'ABANDONED' | 'ALREADY_ABANDONED';
    /** Must run after the commit, never before: it calls the provider. It never throws. */
    readonly afterCommit: () => Promise<void>;
}

/** The fresh read branch 3 needs: only a preapproval nobody authorized may be closed. */
async function readClosableAuthorization(
    input: { readonly payerSubscriptionId: string; readonly authorizationId: string },
    ports: Pick<OfferedCardPayerClosurePorts, 'provider' | 'clock'>
): Promise<NonNullable<CancelOurAuthorizationInput['prior']>> {
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readAuthorization({ authorizationId: input.authorizationId });
    const { snapshot } = assertFreshForAct({ read, act });
    if (snapshot.reference !== input.payerSubscriptionId) {
        logger.error(
            { subscriptionId: input.payerSubscriptionId },
            'Offer closure read reference did not match the agreement payer'
        );
        throw agreementPayerAuthorizing();
    }
    if (snapshot.status !== 'pending' && snapshot.status !== 'cancelled')
        throw agreementPayerAuthorizing();
    return { read, act };
}

/**
 * First half of closing the pending CARD payer of an offer that staff withdraws or replaces
 * (HOS-3383, AC-8.6, branches 1 to 4). It takes no lock and writes nothing, so it may read the
 * provider; the returned plan carries what {@link closeOfferedCardPayerInTx} checks again.
 *
 * Only a DEFINITIVE refusal proves that the provider holds nothing. An unanswered creation, a
 * bare rejection, a 409 or a 429 may have left a preapproval, so the act is refused until the
 * customer retries or the window expires.
 *
 * @param input.payer - The live CARD payer of the offered version
 * @param input.actor - The staff member; never the agreement's own customer
 * @param ports - The provider and the clock of the fresh read
 * @returns How the attempt closes
 * @throws {ServiceError} 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` while the provider may hold something
 *   unknown; 409 `AGREEMENT_PAYER_AUTHORIZING` when the customer already authorized; 403 when the
 *   actor is the customer or may not manage agreements
 */
export async function prepareOfferedCardPayerClosure(
    input: { readonly payer: { readonly id: string }; readonly actor: OfferClosureActor },
    ports: Pick<OfferedCardPayerClosurePorts, 'provider' | 'clock'>
): Promise<OfferedCardPayerClosurePlan> {
    const attempt = await findPendingAttemptById({ subscriptionId: input.payer.id });
    const payer = attempt?.subscription;
    if (!attempt || payer?.class !== 'ACUERDO' || payer.paymentMethod !== 'CARD' || !payer.userId)
        throw new Error('Only a CARD agreement payer closes through this act');
    assertOfferClosureActor({ actor: input.actor, customerUserId: payer.userId });
    const subject = { payerSubscriptionId: payer.id, customerUserId: payer.userId };
    if (payer.status === 'ABANDONED') return { ...subject, kind: 'ALREADY_ABANDONED' };
    if (payer.status !== 'PENDING_AUTHORIZATION') throw agreementPayerAuthorizing();
    // One predicate with S40: branches 1 and 4 are its refusals, 2 and 3 its two ways through.
    const gate = resolvePendingAttemptCancellability({ commitment: attempt });
    const key = attempt.idempotencyKey;
    if (!gate.cancellable || !key?.completedAt) throw previousAttemptInProgress();
    const observed = {
        providerId: gate.providerLink?.providerId ?? null,
        newestKey: key.key,
        newestKeyCompletedAt: key.completedAt
    };
    if (!gate.providerLink) return { ...subject, kind: 'LOCAL_ONLY', observed };
    const authorizationId = gate.providerLink.providerId;
    const prior = await readClosableAuthorization(
        { payerSubscriptionId: payer.id, authorizationId },
        ports
    );
    return { ...subject, kind: 'CANCEL_AT_PROVIDER', observed, authorizationId, prior };
}

/** Whether the version has a live payer: the one of a newer attempt, once ours is abandoned. */
async function hasLivePayer(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
}): Promise<boolean> {
    const [row] = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, input.versionId),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .limit(1);
    return row !== undefined;
}

/** Whether the attempt under the lock is still the one the plan was made for. */
async function isUnchanged(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly observed: ObservedAttempt;
    readonly providerId: string | null;
}): Promise<boolean> {
    const { tx, payerSubscriptionId, observed, providerId } = input;
    if (providerId !== observed.providerId) return false;
    const current = await findPendingAttemptById({ subscriptionId: payerSubscriptionId, tx });
    const key = current?.idempotencyKey;
    return (
        key?.key === observed.newestKey &&
        key.completedAt?.getTime() === observed.newestKeyCompletedAt.getTime()
    );
}

/** Cancels the preapproval, best effort: the decision is recorded, so the sweep retries. */
async function cancelClosedAttempt(
    plan: Extract<OfferedCardPayerClosurePlan, { kind: 'CANCEL_AT_PROVIDER' }>,
    ports: OfferedCardPayerClosurePorts
): Promise<void> {
    const { payerSubscriptionId: subscriptionId, customerUserId, authorizationId, prior } = plan;
    try {
        const { outcome } = await cancelOurAuthorization(
            {
                subscriptionId,
                userId: customerUserId,
                authorizationId,
                kind: 'ATTEMPT_CANCELLED',
                prior
            },
            ports
        );
        if (outcome !== 'CONFIRMED' && outcome !== 'ALREADY_CANCELLED')
            logger.warn(
                { subscriptionId, outcome },
                'Preapproval of a closed offer will be cancelled by the sweep'
            );
    } catch (error) {
        logger.error(
            { subscriptionId, error },
            'Preapproval of a closed offer will be cancelled by the sweep'
        );
    }
}

/**
 * Second half of {@link prepareOfferedCardPayerClosure}, in the withdraw or replace transaction
 * and BEFORE it closes the version: re-checks under the locks everything the plan relied on, then
 * abandons the payer and its children (S43, drifted children forced, AC-6.13). When the provider
 * holds a preapproval it also records the decision to cancel it, so a lost answer or a failed
 * call never leaves it alive without a trace. It never calls the provider.
 *
 * A payer somebody else already abandoned (typically S3) leaves nothing to close and is not a
 * mismatch, unless the customer has started a newer attempt on the same version.
 *
 * @param input.tx - The act's transaction
 * @param input.scopeLock - Proof that it holds the agreement and its versions
 * @param input.plan - What {@link prepareOfferedCardPayerClosure} returned
 * @param input.actor - The staff member
 * @param input.now - The act's instant
 * @param ports - Used only by the returned after-commit work
 * @returns The outcome, and the work to run once the transaction commits
 * @throws {ServiceError} 409 `AGREEMENT_PAYER_AUTHORIZING` when anything changed; the caller must
 *   let it roll the transaction back
 */
export async function closeOfferedCardPayerInTx(
    input: {
        readonly tx: DrizzleClient;
        readonly scopeLock: AgreementScopeLock;
        readonly plan: OfferedCardPayerClosurePlan;
        readonly actor: OfferClosureActor;
        readonly now: Date;
    },
    ports: OfferedCardPayerClosurePorts
): Promise<OfferedCardPayerClosure> {
    const { tx, scopeLock, plan, actor, now } = input;
    const { payerSubscriptionId, customerUserId } = plan;
    assertOfferClosureActor({ actor, customerUserId });
    const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
        subscriptionId: payerSubscriptionId,
        tx
    });
    const versionId = locked?.subscription.agreementVersionId;
    const offer = versionId ? await agreementModel.findVersionWithLines({ versionId, tx }) : null;
    if (!locked || !versionId || offer?.agreement.id !== scopeLock.agreementId)
        throw new Error('Agreement scope lock does not match payer');
    if (offer.version.status !== 'OFFERED' || offer.agreement.status !== 'OFFERED')
        throw agreementPayerAuthorizing();
    if (locked.subscription.status === 'ABANDONED') {
        if (await hasLivePayer({ tx, versionId })) throw agreementPayerAuthorizing();
        return { outcome: 'ALREADY_ABANDONED', afterCommit: async () => undefined };
    }
    if (
        locked.subscription.status !== 'PENDING_AUTHORIZATION' ||
        plan.kind === 'ALREADY_ABANDONED' ||
        !(await isUnchanged({
            tx,
            payerSubscriptionId,
            observed: plan.observed,
            providerId: locked.providerLink?.providerId ?? null
        }))
    )
        throw agreementPayerAuthorizing();
    const { changedVerticals } = await abandonPendingAgreementPayer({
        tx,
        payer: { id: payerSubscriptionId },
        // FORCE is a staff act (it is audited as one): the owner's own closure marks drift.
        ...(isOfferOwner(actor)
            ? { onMismatch: 'MARK' as const }
            : { onMismatch: 'FORCE' as const, actorId: actor.id }),
        now
    });
    if (plan.kind === 'CANCEL_AT_PROVIDER')
        await recordProviderCancellationDecided({
            tx,
            subscriptionId: payerSubscriptionId,
            transition: 'S40',
            decidedAt: now,
            actor: offerClosureAuditActor(actor),
            correlationId: randomUUID(),
            changes: [{ field: 'status', old: 'PENDING_AUTHORIZATION', new: 'ABANDONED' }]
        });
    return {
        outcome: 'ABANDONED',
        afterCommit: async () => {
            await emitAgreementCoverageChanges(
                { userId: customerUserId, verticals: changedVerticals },
                ports.coverageNotices
            );
            if (plan.kind === 'CANCEL_AT_PROVIDER') await cancelClosedAttempt(plan, ports);
        }
    };
}
