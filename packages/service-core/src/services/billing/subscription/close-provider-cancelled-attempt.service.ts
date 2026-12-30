import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    eq,
    findPendingAttemptById,
    getDb,
    payments,
    reconciliationInventoryModel,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import { ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { closeProviderCancelledAgreementAttempt } from '../agreement/close-provider-cancelled-agreement-attempt.js';
import { isAgreementChild } from '../facts/agreement-facts.js';
import { type BillingFactSink, emitBillingFact } from '../facts/billing-fact-sink.js';
import { enqueueAttemptNotCompletedNotice } from './attempt-not-completed-notice.js';
import type { CancelPendingAttemptRetainedPaymentPorts } from './cancel-pending-attempt.service.js';
import { reevaluateRetainedPayments } from './expire-authorization-windows.service.js';
import { providerLinkCancellationSeen } from './provider-link-cancellation-seen.js';
import { recordCancellationSeen } from './subscription-billing-ports.js';

const logger = createLogger('close-provider-cancelled-attempt');

/** Ports of {@link closeProviderCancelledAttempt}. */
export interface CloseProviderCancelledAttemptPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly billingFacts?: BillingFactSink;
    /** S5/S7 ports, used when the closed successor's predecessor holds an S19 retention. */
    readonly retainedPayments?: CancelPendingAttemptRetainedPaymentPorts;
}

/** What the re-read of a pending attempt decided. */
export type CloseProviderCancelledAttemptResult =
    /** The provider had cancelled it: this call closed the row. */
    | { readonly outcome: 'CLOSED' }
    /** The provider still waits for the payer: the stored checkout works. */
    | { readonly outcome: 'STILL_PENDING' }
    | {
          readonly outcome: 'NOT_APPLICABLE';
          readonly reason:
              | 'ALREADY_DECLINED'
              | 'NOT_PENDING'
              | 'NOT_A_LINKED_CARD_ATTEMPT'
              | 'REFERENCE_MISMATCH'
              | 'AUTHORIZED_AT_PROVIDER'
              | 'HAS_PAYMENT_FACT'
              | 'LOST_RACE';
      };

/**
 * S41 (HOS-4525): closes a pending card attempt the PROVIDER already cancelled, as
 * `CHARGE_DECLINED`.
 *
 * When the first charge is in the future, a rejected card is only a rejected card VALIDATION:
 * its notice names neither the subscription nor the authorization and is never recorded as a
 * charge, so S16 (which needs a rejected charge) never runs. The authorization itself, re-read
 * by id, is what says the attempt is over. Nothing here reads or records the validation.
 *
 * An attempt that already has a payment fact belongs to S16 (or S4), which also knows why the
 * charge was rejected, so it is left alone. A successor's predecessor is never written: once the
 * successor is not live the succession is over (HOS-2351), and the payments S19 retained on the
 * predecessor are re-evaluated as in S3 and S40.
 *
 * @param input.subscriptionId - The pending attempt
 * @param input.userId - When given, the owner the attempt must belong to
 * @param ports - Provider, clock and optional listeners
 * @returns Whether the attempt was closed, is still open, or is not this transition's
 * @throws ServiceError `NOT_FOUND` when the row does not exist or belongs to somebody else
 */
export async function closeProviderCancelledAttempt(
    input: { readonly subscriptionId: string; readonly userId?: string },
    ports: CloseProviderCancelledAttemptPorts
): Promise<CloseProviderCancelledAttemptResult> {
    const candidate = await findPendingAttemptById({ subscriptionId: input.subscriptionId });
    if (
        !candidate ||
        (input.userId !== undefined && candidate.subscription.userId !== input.userId)
    )
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Subscription not found');
    const { subscription, providerLink } = candidate;
    if (isAgreementChild(subscription))
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_A_LINKED_CARD_ATTEMPT' };
    if (subscription.status === 'CHARGE_DECLINED')
        return { outcome: 'NOT_APPLICABLE', reason: 'ALREADY_DECLINED' };
    if (subscription.status !== 'PENDING_AUTHORIZATION')
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_PENDING' };
    if (
        (subscription.class !== 'PRINCIPAL' && subscription.class !== 'ACUERDO') ||
        subscription.paymentMethod !== 'CARD' ||
        providerLink === null
    )
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_A_LINKED_CARD_ATTEMPT' };

    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readAuthorization({
        authorizationId: providerLink.providerId
    });
    const { snapshot, readAt } = assertFreshForAct({ read, act });
    if (snapshot.reference !== subscription.id) {
        logger.error(
            { subscriptionId: subscription.id },
            'Pending attempt read reference did not match the subscription'
        );
        return { outcome: 'NOT_APPLICABLE', reason: 'REFERENCE_MISMATCH' };
    }
    if (snapshot.status === 'pending') return { outcome: 'STILL_PENDING' };
    if (snapshot.status !== 'cancelled')
        return { outcome: 'NOT_APPLICABLE', reason: 'AUTHORIZED_AT_PROVIDER' };

    const now = ports.clock.now();
    if (subscription.class === 'ACUERDO') {
        return closeProviderCancelledAgreementAttempt({
            subscription,
            providerLink,
            now,
            readAt
        });
    }
    const written = await getDb().transaction(async (tx) => {
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            subscriptionId: subscription.id,
            tx
        });
        if (
            locked?.subscription.status !== 'PENDING_AUTHORIZATION' ||
            locked.providerLink?.providerId !== providerLink.providerId
        )
            return 'LOST_RACE' as const;
        const [fact] = await tx
            .select({ id: payments.id })
            .from(payments)
            .where(eq(payments.subscriptionId, subscription.id))
            .limit(1);
        if (fact) return 'HAS_PAYMENT_FACT' as const;
        const [closed] = await tx
            .update(subscriptions)
            .set({ status: 'CHARGE_DECLINED', updatedAt: now })
            .where(
                and(
                    eq(subscriptions.id, subscription.id),
                    eq(subscriptions.status, 'PENDING_AUTHORIZATION')
                )
            )
            .returning();
        if (!closed) return 'LOST_RACE' as const;
        await enqueueAttemptNotCompletedNotice({ tx, subscription: closed });
        return 'CLOSED' as const;
    });
    if (written !== 'CLOSED') return { outcome: 'NOT_APPLICABLE', reason: written };

    logger.info(
        { subscriptionId: subscription.id, isPlanChange: subscription.succeedsId !== null },
        'Closed a pending attempt the provider had already cancelled'
    );
    await recordCancellationSeen({
        annotator: providerLinkCancellationSeen,
        subscriptionId: subscription.id,
        seenAt: readAt
    });
    const vertical = VerticalEnumSchema.safeParse(subscription.vertical);
    if (subscription.userId && vertical.success)
        emitBillingFact({
            sink: ports.billingFacts,
            fact: {
                kind: 'CHECKOUT_ABANDONED',
                userId: subscription.userId,
                vertical: vertical.data,
                subscriptionId: subscription.id,
                subscriptionClass: 'PRINCIPAL',
                actorKind: 'SYSTEM',
                reason: 'PROVIDER_CANCELLED',
                secondsInPending: Math.max(
                    0,
                    Math.floor((now.getTime() - subscription.createdAt.getTime()) / 1000)
                ),
                occurredAt: now
            }
        });
    if (subscription.succeedsId !== null)
        await reevaluateRetainedPayments(
            { predecessorId: subscription.succeedsId },
            {
                provider: ports.provider,
                clock: ports.clock,
                ...(ports.billingFacts ? { billingFacts: ports.billingFacts } : {}),
                ...ports.retainedPayments
            }
        );
    return { outcome: 'CLOSED' };
}
