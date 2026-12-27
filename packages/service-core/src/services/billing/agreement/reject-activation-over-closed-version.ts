import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    payments,
    providerLinks,
    type SelectSubscription
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { createPaymentReconciliationMarkPayments } from '../payment/payment-ledger';
import { cancelOurAuthorization } from '../reconciliation/cancel-our-authorization';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision';
import { REFUNDABLE_PAYMENT_STATUSES } from '../refund/refund-source';
import type { BeforeCancelNotice } from '../subscription/start-subscription.service';
import { abandonPendingAgreementPayer } from './abandon-pending-agreement-payer.ts';

const logger = createLogger('agreement-closed-version');

/** What the after-commit cancellation needs, captured inside the rejecting transaction. */
export interface RejectedActivation {
    readonly payerSubscriptionId: string;
    readonly userId: string;
    readonly authorizationId: string | null;
    readonly hungPayments: number;
}

/** Ports of {@link cancelRejectedActivation}. */
export interface CancelRejectedActivationPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly beforeCancelNotice: BeforeCancelNotice;
}

/**
 * The provider authorized a pending payer whose version or agreement is no longer offered
 * (HOS-3554, AC-5.5): nothing is activated. In the funnel's transaction the payer and its
 * children become `ABANDONED` (S42, never AG4), the decision to cancel the preapproval is
 * recorded, and MOT:26 opens on the payer with every credited payment hung on it, so staff
 * refunds from the mark. The caller holds the agreement, its versions and the payer, and
 * already checked that the payer is still pending: without that check a second activation would
 * cancel a live agreement.
 *
 * @param input.tx - The funnel's transaction
 * @param input.payer - The CARD payer, locked and still pending
 * @param input.now - The act's instant
 * @returns What {@link cancelRejectedActivation} needs once the transaction commits
 */
export async function rejectActivationOverClosedVersion(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'id'> & { readonly userId: string };
    readonly now: Date;
}): Promise<RejectedActivation> {
    const { tx, payer, now } = input;
    await abandonPendingAgreementPayer({ tx, payer, onMismatch: 'MARK', now });
    const correlationId = crypto.randomUUID();
    await recordProviderCancellationDecided({
        tx,
        subscriptionId: payer.id,
        transition: 'S40',
        decidedAt: now,
        actor: { type: 'provider' },
        correlationId,
        changes: [{ field: 'status', old: 'PENDING_AUTHORIZATION', new: 'ABANDONED' }]
    });
    const credited = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
            and(
                eq(payments.subscriptionId, payer.id),
                inArray(payments.status, [...REFUNDABLE_PAYMENT_STATUSES])
            )
        )
        .orderBy(asc(payments.id));
    const hangable = credited.map(({ id }) => ({ source: 'PAYMENT' as const, id }));
    // S14 hangs one payment per call; without any the mark still opens, to be checked by staff.
    for (const payment of hangable.length > 0 ? hangable : [undefined])
        await openReconciliationMark(
            {
                tx,
                subject: { kind: 'SUBSCRIPTION', subscriptionId: payer.id },
                reason: 'ACTIVACION_SOBRE_VERSION_CERRADA',
                ...(payment ? { payment } : {}),
                actor: { type: 'provider' },
                correlationId
            },
            { markPayments: createPaymentReconciliationMarkPayments({ now: () => now }) }
        );
    const [link] = await tx
        .select({ authorizationId: providerLinks.providerId })
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, payer.id))
        .limit(1);
    return {
        payerSubscriptionId: payer.id,
        userId: payer.userId,
        authorizationId: link?.authorizationId ?? null,
        hungPayments: hangable.length
    };
}

/**
 * After-commit half of {@link rejectActivationOverClosedVersion}: alerts Sentry and cancels the
 * preapproval, with the notice first. It never throws: the decision is already recorded, so a
 * notice still queued or a failed call is retried by `our-cancellation-retry`.
 *
 * @param input.rejection - What the committed transaction captured
 * @param ports - The provider, the clock and the before-cancel notice
 */
export async function cancelRejectedActivation(
    { rejection }: { readonly rejection: RejectedActivation },
    ports: CancelRejectedActivationPorts
): Promise<void> {
    const { payerSubscriptionId: subscriptionId, userId, authorizationId } = rejection;
    logger.error(
        {
            error: new Error('Provider authorized an agreement that is no longer offered'),
            subscriptionId,
            hungPayments: rejection.hungPayments
        },
        'Agreement activation refused over a closed version; the mark waits for staff',
        { capture: true }
    );
    if (!authorizationId) return;
    try {
        await cancelOurAuthorization(
            { subscriptionId, userId, authorizationId, kind: 'ATTEMPT_CANCELLED' },
            ports
        );
    } catch (error) {
        logger.error(
            { subscriptionId, error },
            'Cancellation of a refused agreement activation will be retried by the sweep'
        );
    }
}
