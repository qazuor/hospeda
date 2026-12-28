import {
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    type SelectSubscription
} from '@repo/db';
import { type AgreementFactLines, readAgreementFactLines } from '../facts/agreement-facts.js';
import {
    BEFORE_CANCEL_TEMPLATE_BY_KIND,
    type BeforeCancelNoticeKind
} from '../subscription/before-cancel-notice-kinds.js';
import { readAgreementNoticeSubject } from './agreement-notice-subject.ts';
import type { PayerTransition, SubscriptionStatus } from './payer-transition.ts';
import {
    type PayerPropagationResult,
    propagatePayerTransition
} from './propagate-payer-transition.ts';

/** The act the customer is told about, with what only that act's mail needs. */
type AgreementCancellationNotice =
    | {
          readonly kind: Extract<BeforeCancelNoticeKind, 'SCHEDULED_CANCELLATION'>;
          /** The end the act wrote on the payer and its children. */
          readonly serviceEndsAt: Date;
      }
    | {
          readonly kind: Extract<BeforeCancelNoticeKind, 'DIRECT_CANCELLATION' | 'REVOCATION'>;
      };

/**
 * Queues the one mail of an act that cancels an agreement, in the act's own transaction: it
 * commits or rolls back with the cancellation, and a MANUAL payer, which has nothing to cancel at
 * the provider, gets it too.
 *
 * The dedup key is the one the before-cancel port builds for the same subscription and kind, so
 * the provider half that runs after the commit (and every retry of the sweep) finds this row and
 * waits for it instead of queueing a second mail.
 *
 * @param input.tx - The act's transaction
 * @param input.payerSubscriptionId - The `ACUERDO` row
 * @param input.notice - The act, and the scheduled end when it has one
 * @returns Nothing; an account without an address gets no mail and never blocks the act
 */
async function enqueueAgreementCancellationNotice(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly notice: AgreementCancellationNotice;
}): Promise<void> {
    const { tx, payerSubscriptionId, notice } = input;
    const read = await readAgreementNoticeSubject({ tx, payerSubscriptionId });
    if (!read) return;
    const template = BEFORE_CANCEL_TEMPLATE_BY_KIND[notice.kind];
    await emailOutboxModel.enqueue(
        {
            recipientUserId: read.recipient.userId,
            recipientEmail: read.recipient.email,
            template,
            payload: {
                subscriptionId: payerSubscriptionId,
                locale: read.locale,
                ...read.subject,
                ...(notice.kind === 'SCHEDULED_CANCELLATION'
                    ? { serviceEndsAt: notice.serviceEndsAt.toISOString() }
                    : {})
            },
            dedupKey: buildEmailDedupKey({
                recipient: read.recipient.userId,
                template,
                occurrence: buildEventOccurrence({ eventId: payerSubscriptionId })
            })
        },
        tx
    );
}

/** What an act that cancels a payer needs after its commit. */
export interface AgreementPayerCancellation {
    /** Read inside the transaction, for the act's single analytics fact. */
    readonly lines: AgreementFactLines;
    /** One coverage notice each. */
    readonly changedVerticals: PayerPropagationResult['changedVerticals'];
}

/**
 * The agreement half of an act that cancels a payer (S11, S23, S24, S36), in the act's own
 * transaction and AFTER its guarded write of the payer: the children follow (S48, S49), the
 * agreement ends when the transition is terminal (AG4), and the customer's one mail is queued.
 * It writes no payer, records no decision and calls no provider: those stay in the act.
 *
 * @param input.tx - The act's transaction
 * @param input.payer - The `ACUERDO` row as read under its lock, before the act wrote it
 * @param input.transition - What the act wrote; a terminal one carries the scope lock
 * @param input.notice - The customer's mail
 * @param input.now - The act's instant
 * @param input.onMismatch - `FORCE` only for the terminal staff acts; a customer is never refused
 * @param input.staffActorId - The staff member, when the act is not the customer's own
 * @returns What the after-commit half needs
 */
export async function cancelAgreementPayerInTx(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'id' | 'status' | 'agreementVersionId'>;
    readonly transition: Extract<PayerTransition, { kind: 'CANCEL_SCHEDULED' | 'CANCELLED' }>;
    readonly notice: AgreementCancellationNotice;
    readonly now: Date;
    readonly onMismatch: 'MARK' | 'FORCE';
    readonly staffActorId?: string;
}): Promise<AgreementPayerCancellation> {
    const { tx, payer, transition, notice, now, onMismatch, staffActorId } = input;
    const { changedVerticals } = await propagatePayerTransition({
        tx,
        payerSubscriptionId: payer.id,
        payerPreviousStatus: payer.status as SubscriptionStatus,
        transition,
        now,
        onMismatch,
        actorId: staffActorId
    });
    await enqueueAgreementCancellationNotice({ tx, payerSubscriptionId: payer.id, notice });
    return { lines: await readAgreementFactLines({ tx, payer }), changedVerticals };
}
