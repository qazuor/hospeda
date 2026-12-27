/**
 * S12 on an agreement payer (HOS-3569): the end-of-service date of a `CANCEL_SCHEDULED` payer
 * arrived, so the payer, its children and the agreement end in ONE transaction of the caller.
 * The propagation is the only writer of the children, of their coverage losses and of the
 * agreement (AG4). A payer covers nothing itself, holds no add-on and has no succession, so none
 * of the principal's other steps apply. Like the rest of S12 it calls no provider, enqueues no
 * mail and never touches the payer's `service_ends_at`.
 */
import {
    type AgreementEndReason,
    and,
    type DomainEventActorType,
    eq,
    reconciliationInventoryModel,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode, type VerticalValue } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { lockAgreementScopeForPayer } from '../agreement/agreement-scope-lock.ts';
import { propagatePayerTransition } from '../agreement/propagate-payer-transition.ts';
import { type AgreementFactLines, readAgreementFactLines } from '../facts/agreement-facts';
import {
    lockDueRow,
    parseInput,
    type S12Input,
    type S12SkippedOutcome,
    stateChanged
} from './service-end-s12';

const logger = createLogger('service-end-s12-agreement');

/** What S12 did on an agreement payer. */
export type S12PayerResult =
    | {
          readonly outcome: 'CANCELLED';
          readonly subscriptionId: string;
          readonly userId: string;
          /** The verticals whose coverage changed, for the after-commit notices. */
          readonly changedVerticals: readonly VerticalValue[];
          /** Read inside the transaction, for the after-commit analytics fact. */
          readonly lines: AgreementFactLines;
          readonly cancellationReason: string | null;
          readonly createdAt: Date;
      }
    | { readonly outcome: S12SkippedOutcome; readonly subscriptionId: string };

/** Why the agreement ended, by who decided to cancel. A delegate acts as the customer. */
const END_REASON_BY_ACTOR = {
    owner: 'CUSTOMER_CANCELLED',
    delegate: 'CUSTOMER_CANCELLED',
    admin: 'STAFF_CANCELLED',
    job: 'PROVIDER_CANCELLED',
    provider: 'PROVIDER_CANCELLED'
} as const satisfies Record<DomainEventActorType, AgreementEndReason>;

/**
 * Ends an agreement whose scheduled date arrived, inside the caller's transaction. The agreement
 * and its versions are locked BEFORE the payer (the global lock order), so a concurrent run or
 * writer waits and then finds the payer `CANCELLED`: nothing is written twice. A child in an
 * unexpected state never stops the end: the propagation marks it.
 *
 * @param input.tx - The caller's transaction
 * @param input.subscriptionId - The `ACUERDO` row
 * @param input.now - The instant of the run
 * @returns `CANCELLED` with what the after-commit halves need, or why nothing was written
 * @throws ServiceError when the row does not exist or left its state under the lock
 */
export async function serviceEndS12ForPayer(input: S12Input): Promise<S12PayerResult> {
    parseInput(input);
    const { tx, subscriptionId, now } = input;
    const scopeLock = await lockAgreementScopeForPayer({ tx, payerSubscriptionId: subscriptionId });
    const due = await lockDueRow({ ...input, expectedClass: 'ACUERDO' });
    if (!due.due) return { outcome: due.outcome, subscriptionId };
    if (!scopeLock || !due.userId)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            `Agreement payer ${subscriptionId} has no agreement or user`,
            undefined,
            'S12_PAYER_WITHOUT_SUBJECT'
        );
    const decision = await reconciliationInventoryModel.findCancellationDecision({
        subscriptionId,
        tx
    });
    const [written] = await tx
        .update(subscriptions)
        .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null, updatedAt: now })
        .where(
            and(eq(subscriptions.id, subscriptionId), eq(subscriptions.status, 'CANCEL_SCHEDULED'))
        )
        .returning({
            agreementVersionId: subscriptions.agreementVersionId,
            cancellationReason: subscriptions.cancellationReason,
            createdAt: subscriptions.createdAt
        });
    if (!written) stateChanged(subscriptionId);
    const lines = await readAgreementFactLines({ tx, payer: written });
    const cause = decision ? END_REASON_BY_ACTOR[decision.actorType] : 'PROVIDER_CANCELLED';
    const { changedVerticals, mismatchedChildIds } = await propagatePayerTransition({
        tx,
        payerSubscriptionId: subscriptionId,
        payerPreviousStatus: 'CANCEL_SCHEDULED',
        transition: { kind: 'CANCELLED', cause, scopeLock },
        now,
        onMismatch: 'MARK'
    });
    logger.info({ subscriptionId, cause, mismatchedChildIds }, 'S12 ended an agreement');
    return {
        outcome: 'CANCELLED',
        subscriptionId,
        userId: due.userId,
        changedVerticals,
        lines,
        cancellationReason: written.cancellationReason,
        createdAt: written.createdAt
    };
}
