import { randomUUID } from 'node:crypto';
import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    providerLinks,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import { VerticalEnumSchema } from '@repo/schemas';
import { z } from 'zod';
import { lockAgreementScopeForPayer } from '../agreement/agreement-scope-lock';
import { emitAgreementCoverageChanges } from '../agreement/emit-agreement-coverage-changes';
import { propagatePayerTransition } from '../agreement/propagate-payer-transition';
import { recordCoverageLossForRow } from '../coverage/coverage-loss';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision';
import { isSuccessorOfPayingPredecessor } from './paying-predecessor-successor';
import { enqueueSignupDeclinedNotice } from './signup-declined-notice';
import type { BeforeCancelNotice } from './start-subscription.service';
import {
    type CancellationSeenAnnotator,
    noCancellationSeenAnnotation,
    noCreditedPayments,
    recordAuthorizationSeenAlive,
    recordCancellationSeen,
    type SubscriptionPayments,
    type SuccessionCloser,
    unimplementedSuccessionCloser
} from './subscription-billing-ports';

const logger = createLogger('decline-first-charge');

const DeclineFirstChargeInputSchema = z.strictObject({ chargeId: z.string().min(1) });

export type DeclineFirstChargeResult =
    | {
          readonly outcome: 'DECLINED';
          readonly subscriptionId: string;
          readonly cancelCall: 'SENT' | 'FAILED' | 'DEFERRED' | 'NOT_NEEDED';
          readonly successionClosed: boolean;
      }
    | {
          readonly outcome: 'NOT_APPLICABLE';
          readonly reason:
              | 'CHARGE_NOT_REJECTED'
              | 'NO_SUBSCRIPTION'
              | 'NOT_ACTIVE'
              | 'AUTHORIZATION_NOT_CANCELLED'
              | 'HAS_CREDITED_PAYMENT'
              | 'LEFT_TO_S4'
              | 'LOST_RACE';
      };

export interface DeclineFirstChargePorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly payments?: SubscriptionPayments;
    readonly successionCloser?: SuccessionCloser;
    readonly cancellationSeen?: CancellationSeenAnnotator;
    /** Receives the post-commit `REMOVED` notice (B4.2); defaults to the unwired logger. */
    readonly coverageNotices?: CoverageNotices;
}

/**
 * S16 closes a signup after its first rejected charge. For HOS-1731, a pending signup
 * enters only when its authorization has already been read as cancelled, because cancelling
 * a live checkout could destroy a successful retry. Active signups retain the existing path.
 * `CHARGE_DECLINED` emits no coverage source, so active coverage removal is notified after commit.
 *
 * On an agreement payer the children follow (S44) and an agreement that had started ends (AG4)
 * in the same transaction; one still offered stays offered (HOS-3555, AC-5.3). A credit takes the
 * payer's row before it writes the payment, so the payer is asked again under that lock, and the
 * authorization is cancelled only after the commit: a retry approved meanwhile keeps both the
 * agreement and its authorization.
 */
export async function declineFirstCharge(
    input: { readonly chargeId: string },
    ports: DeclineFirstChargePorts
): Promise<DeclineFirstChargeResult> {
    const value = DeclineFirstChargeInputSchema.parse(input);
    const payments = ports.payments ?? noCreditedPayments;
    const successionCloser = ports.successionCloser ?? unimplementedSuccessionCloser;

    const chargeAct = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act: chargeAct });
    const chargeRead = await ports.provider.readCharge({ chargeId: value.chargeId });
    const { snapshot: charge } = assertFreshForAct({ read: chargeRead, act: chargeAct });
    if (charge.status !== 'rejected')
        return { outcome: 'NOT_APPLICABLE', reason: 'CHARGE_NOT_REJECTED' };
    if (charge.authorizationId === null)
        return { outcome: 'NOT_APPLICABLE', reason: 'NO_SUBSCRIPTION' };

    const [row] = await getDb()
        .select({ subscription: subscriptions, providerLink: providerLinks })
        .from(providerLinks)
        .innerJoin(subscriptions, eq(subscriptions.id, providerLinks.subscriptionId))
        .where(eq(providerLinks.providerId, charge.authorizationId))
        .limit(1);
    if (!row) return { outcome: 'NOT_APPLICABLE', reason: 'NO_SUBSCRIPTION' };
    const { subscription, providerLink } = row;
    const sourceStatus = subscription.status;
    const isPendingSignup = sourceStatus === 'PENDING_AUTHORIZATION';
    const isAgreement = subscription.class === 'ACUERDO';
    if (
        (sourceStatus !== 'ACTIVE' && !isPendingSignup) ||
        (subscription.class !== 'PRINCIPAL' && !isAgreement)
    )
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_ACTIVE' };

    if (await payments.hasCreditedPayment({ subscriptionId: subscription.id }))
        return { outcome: 'NOT_APPLICABLE', reason: 'HAS_CREDITED_PAYMENT' };
    // The successor of a paying predecessor belongs to S4 (AC:B7:4, DEC-SUB-022), read by the
    // same predicate S4 uses; every other successor dies here as a signup.
    if (await isSuccessorOfPayingPredecessor({ subscription, payments }))
        return { outcome: 'NOT_APPLICABLE', reason: 'LEFT_TO_S4' };

    const rereadAuthorization = async () => {
        const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
        actStartInstant({ act });
        const read = await ports.provider.readAuthorization({
            authorizationId: providerLink.providerId
        });
        const fresh = assertFreshForAct({ read, act });
        return { status: fresh.snapshot.status, readAt: fresh.readAt };
    };

    const authorization = await rereadAuthorization();
    if (isPendingSignup && authorization.status !== 'cancelled')
        return { outcome: 'NOT_APPLICABLE', reason: 'AUTHORIZATION_NOT_CANCELLED' };
    const alreadyCancelled = authorization.status === 'cancelled';
    const observation = {
        annotator: ports.cancellationSeen ?? noCancellationSeenAnnotation,
        subscriptionId: subscription.id
    };
    if (alreadyCancelled)
        await recordCancellationSeen({ ...observation, seenAt: authorization.readAt });
    else await recordAuthorizationSeenAlive({ ...observation, seenAt: authorization.readAt });

    const cancelAtProvider = async (): Promise<'SENT' | 'FAILED' | 'DEFERRED' | 'NOT_NEEDED'> => {
        if (alreadyCancelled) return 'NOT_NEEDED';
        const notice = await ports.beforeCancelNotice.beforeCancel({
            subscriptionId: subscription.id,
            userId: subscription.userId ?? '',
            kind: 'FIRST_CHARGE_DECLINED'
        });
        if (notice === 'NOT_YET_SENT') return 'DEFERRED';
        if (notice === 'NO_RECIPIENT' || notice === 'DELIVERY_EXHAUSTED') {
            logger.warn(
                { subscriptionId: subscription.id, notice },
                'Before-cancel notice is not deliverable'
            );
        }
        try {
            await ports.provider.cancel({ authorizationId: providerLink.providerId });
        } catch (error) {
            logger.error(
                {
                    subscriptionId: subscription.id,
                    authorizationId: providerLink.providerId,
                    error
                },
                'Declined signup authorization could not be cancelled'
            );
            return 'FAILED';
        }
        try {
            const confirmed = await rereadAuthorization();
            if (confirmed.status === 'cancelled')
                await recordCancellationSeen({ ...observation, seenAt: confirmed.readAt });
            else await recordAuthorizationSeenAlive({ ...observation, seenAt: confirmed.readAt });
        } catch (error) {
            logger.error(
                {
                    subscriptionId: subscription.id,
                    authorizationId: providerLink.providerId,
                    error
                },
                'Could not confirm declined signup authorization cancellation'
            );
        }
        return 'SENT';
    };
    // An agreement cancels after its commit: until then a credit may still win the payer's row.
    let cancelCall = isAgreement ? undefined : await cancelAtProvider();

    const declined = await getDb().transaction(async (tx) => {
        const declinedAt = ports.clock.now();
        // The agreement goes before its payer in the global lock order; other rows lock nothing.
        const scopeLock = await lockAgreementScopeForPayer({
            tx,
            payerSubscriptionId: subscription.id
        });
        if (scopeLock) {
            await tx
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(eq(subscriptions.id, subscription.id))
                .for('update');
            if (await payments.hasCreditedPayment({ subscriptionId: subscription.id, tx }))
                return { refused: 'HAS_CREDITED_PAYMENT' as const };
        }
        const [updated] = await tx
            .update(subscriptions)
            .set({ status: 'CHARGE_DECLINED', updatedAt: declinedAt })
            .where(
                and(eq(subscriptions.id, subscription.id), eq(subscriptions.status, sourceStatus))
            )
            .returning();
        if (!updated) return { refused: 'LOST_RACE' as const };
        // S16 decided the cancellation; with the re-read already `cancelled` there is no call to
        // confirm, so only a sent, failed or deferred call enters the sweep's retry (AC:B11:6).
        if (!alreadyCancelled) {
            await recordProviderCancellationDecided({
                subscriptionId: subscription.id,
                transition: 'S16',
                decidedAt: declinedAt,
                actor: { type: 'provider' },
                correlationId: randomUUID(),
                changes: [{ field: 'status', old: sourceStatus, new: 'CHARGE_DECLINED' }],
                tx
            });
        }
        const subject = { userId: updated.userId, vertical: updated.vertical };
        const [successor] = await tx
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.succeedsId, subscription.id),
                    eq(subscriptions.class, 'PRINCIPAL'),
                    inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
                )
            )
            .limit(1);
        await enqueueSignupDeclinedNotice({
            tx,
            subscription: updated,
            declineReason: charge.declineReason,
            successionPredecessor: Boolean(successor)
        });
        if (successor)
            await successionCloser.closeSuccession({
                predecessorSubscriptionId: subscription.id,
                tx
            });
        const agreement = scopeLock
            ? await propagatePayerTransition({
                  tx,
                  payerSubscriptionId: subscription.id,
                  payerPreviousStatus: sourceStatus,
                  transition: { kind: 'CHARGE_DECLINED', scopeLock },
                  now: declinedAt,
                  onMismatch: 'MARK'
              })
            : null;
        // coberturaPerdidaEn in the same transaction as the drop (contract §4.1; I-5).
        if (sourceStatus === 'ACTIVE' && updated.userId)
            await recordCoverageLossForRow({
                tx,
                row: { class: updated.class, userId: updated.userId, vertical: updated.vertical },
                now: declinedAt,
                clock: ports.clock
            });
        return { refused: null, successionClosed: Boolean(successor), subject, agreement };
    });
    if (declined.refused !== null) return { outcome: 'NOT_APPLICABLE', reason: declined.refused };

    const vertical = VerticalEnumSchema.safeParse(declined.subject.vertical);
    if (declined.agreement) {
        if (declined.subject.userId)
            await emitAgreementCoverageChanges(
                {
                    userId: declined.subject.userId,
                    verticals: declined.agreement.changedVerticals
                },
                ports.coverageNotices
            );
    } else if (sourceStatus === 'ACTIVE' && declined.subject.userId && vertical.success) {
        try {
            await (ports.coverageNotices ?? unwiredCoverageNotices).emitCoverageChanged({
                userId: declined.subject.userId,
                vertical: vertical.data,
                sourceType: 'SUBSCRIPTION',
                change: 'REMOVED'
            });
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Coverage changed notice failed after charge-declined commit'
            );
        }
    } else if (sourceStatus === 'ACTIVE') {
        logger.error(
            { subscriptionId: subscription.id, vertical: declined.subject.vertical },
            'Charge-declined subscription has no coverage subject to notify'
        );
    }
    if (cancelCall === undefined) {
        // The decline is committed and its S16 decision recorded: the sweep retries what fails here.
        try {
            cancelCall = await cancelAtProvider();
        } catch (error) {
            logger.error(
                { subscriptionId: subscription.id, error },
                'Declined agreement authorization was not cancelled; the sweep retries it'
            );
            cancelCall = 'FAILED';
        }
    }
    return {
        outcome: 'DECLINED',
        subscriptionId: subscription.id,
        cancelCall,
        successionClosed: declined.successionClosed
    };
}
