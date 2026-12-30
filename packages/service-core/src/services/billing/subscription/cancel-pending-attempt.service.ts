import { randomUUID } from 'node:crypto';
import type { Clock } from '@repo/billing-verticals-contract';
import {
    findPendingAttemptById,
    getDb,
    reconciliationInventoryModel,
    subscriptionModel
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import { ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { abandonPendingAgreementPayer } from '../agreement/abandon-pending-agreement-payer.js';
import { assertNotAgreementChild } from '../agreement/agreement-errors.js';
import { isAgreementChild } from '../facts/agreement-facts.js';
import { type BillingFactSink, emitBillingFact } from '../facts/billing-fact-sink.js';
import { cancelOurAuthorization } from '../reconciliation/cancel-our-authorization.js';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision.js';
import { reevaluateRetainedPayments } from './expire-authorization-windows.service.js';
import {
    commitmentTaken,
    previousAttemptInProgress,
    resolvePendingAttemptCancellability
} from './resolve-live-commitment.js';
import type { BeforeCancelNotice } from './start-subscription.service.js';

const logger = createLogger('cancel-pending-attempt');

/** Optional S5/S7 ports used when S40 re-evaluates the payments S19 retained on a predecessor. */
export type CancelPendingAttemptRetainedPaymentPorts = Partial<
    Pick<
        Parameters<typeof reevaluateRetainedPayments>[1],
        'coverageNotices' | 'scheduledChangeApplier' | 'complements'
    >
>;

/**
 * S40 (HOS-1735): let the person abandon their own pending card signup and release its vertical commitment.
 * It is distinct from S39 because S39 means restarting the same option and uses its replacement notice.
 * Since HOS-2344 it also abandons a pending successor (a plan change whose checkout was left open):
 * the predecessor's `succeeded_by_id` is untouched (it is only written when S18 closes a
 * succession, HOS-2351), its deferred courtesy stays open, and the payments S19 retained on it
 * are re-evaluated as in S3.
 * Since HOS-2728 it also abandons an attempt whose newest creation the provider refused (no
 * provider link): nothing exists at the provider, so it neither reads nor cancels anything there.
 * Since HOS-3556 it also abandons a pending agreement payer together with its children (S43); the
 * agreement stays `OFFERED` and no `CHECKOUT_ABANDONED` fact is emitted for it.
 */
export async function cancelPendingAttempt(
    input: { readonly subscriptionId: string; readonly userId: string },
    ports: {
        readonly provider: PaymentProvider;
        readonly clock: Clock;
        readonly beforeCancelNotice: BeforeCancelNotice;
        readonly billingFacts?: BillingFactSink;
        readonly retainedPayments?: CancelPendingAttemptRetainedPaymentPorts;
    }
): Promise<{
    readonly subscriptionId: string;
    readonly outcome: 'ABANDONED' | 'ALREADY_ABANDONED';
}> {
    const candidate = await findPendingAttemptById({ subscriptionId: input.subscriptionId });
    if (!candidate || candidate.subscription.userId !== input.userId)
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Subscription not found');
    assertNotAgreementChild(candidate.subscription);
    if (candidate.subscription.status === 'ABANDONED')
        return { subscriptionId: input.subscriptionId, outcome: 'ALREADY_ABANDONED' };
    const gate = resolvePendingAttemptCancellability({ commitment: candidate });
    if (!gate.cancellable)
        throw gate.refusal === 'COMMITMENT_TAKEN' ? commitmentTaken() : previousAttemptInProgress();
    // HOS-2344: a pending successor is cancellable too. Its predecessor needs no write: once the
    // successor is no longer live, the succession is no longer in progress (HOS-2351).
    const predecessorId = candidate.subscription.succeedsId;
    const link = gate.providerLink;
    // HOS-2728: a creation refused with a measured answer left nothing at the provider, so
    // there is nothing to read (the gate lets only that refusal through without a link).
    const prior =
        link === null ? null : await readCancellableAuthorization({ candidate, link }, ports);
    const refusedKey = link === null ? candidate.idempotencyKey?.key : undefined;

    const now = ports.clock.now();
    const writeResult = await getDb().transaction(async (tx) => {
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            subscriptionId: candidate.subscription.id,
            tx
        });
        if (locked?.subscription.status !== 'PENDING_AUTHORIZATION') {
            return locked?.subscription.status === 'ABANDONED' ? 'ALREADY_ABANDONED' : 'CONFLICT';
        }
        // HOS-2728: a retry (S1) mints its new key under this same row lock. If one got in
        // since the gate, the refused creation is no longer the newest and this cancel loses.
        // Checked BEFORE the link: a retry that already finished has attached its link too,
        // and it is still a retry in progress for the person, not a commitment taken.
        if (refusedKey !== undefined) {
            const current = await findPendingAttemptById({
                subscriptionId: candidate.subscription.id,
                tx
            });
            if (current?.idempotencyKey?.key !== refusedKey) return 'RETRY_IN_PROGRESS';
        }
        if ((locked.providerLink?.providerId ?? null) !== (link?.providerId ?? null)) {
            return 'CONFLICT';
        }
        if (locked.subscription.class === 'ACUERDO') {
            // S40's payer variant (HOS-3556): the children follow in this same transaction.
            await abandonPendingAgreementPayer({
                tx,
                payer: locked.subscription,
                onMismatch: 'MARK',
                now
            });
        } else {
            const changed = await subscriptionModel.abandonReplacedPendingAuthorization({
                subscriptionId: candidate.subscription.id,
                now,
                tx,
                ...(predecessorId === null ? {} : { predecessorId })
            });
            if (!changed.wrote) return 'CONFLICT';
        }
        await recordProviderCancellationDecided({
            subscriptionId: candidate.subscription.id,
            transition: 'S40',
            decidedAt: now,
            actor: { type: 'owner', id: input.userId },
            correlationId: randomUUID(),
            changes: [{ field: 'status', old: 'PENDING_AUTHORIZATION', new: 'ABANDONED' }],
            tx
        });
        return 'ABANDONED';
    });
    if (writeResult === 'CONFLICT') throw commitmentTaken();
    if (writeResult === 'RETRY_IN_PROGRESS') throw previousAttemptInProgress();
    if (writeResult === 'ALREADY_ABANDONED')
        return { subscriptionId: input.subscriptionId, outcome: 'ALREADY_ABANDONED' };

    if (
        candidate.subscription.userId &&
        candidate.subscription.class === 'PRINCIPAL' &&
        candidate.subscription.vertical
    ) {
        const vertical = VerticalEnumSchema.safeParse(candidate.subscription.vertical);
        if (vertical.success && !isAgreementChild(candidate.subscription))
            emitBillingFact({
                sink: ports.billingFacts,
                fact: {
                    kind: 'CHECKOUT_ABANDONED',
                    userId: candidate.subscription.userId,
                    vertical: vertical.data,
                    subscriptionId: candidate.subscription.id,
                    subscriptionClass: 'PRINCIPAL',
                    actorKind: 'USER',
                    reason: 'USER_CANCELLED',
                    secondsInPending: Math.max(
                        0,
                        Math.floor(
                            (now.getTime() - candidate.subscription.createdAt.getTime()) / 1000
                        )
                    ),
                    occurredAt: now
                }
            });
    }

    if (prior !== null && link !== null && prior.status === 'pending') {
        const { outcome } = await cancelOurAuthorization(
            {
                subscriptionId: candidate.subscription.id,
                userId: input.userId,
                authorizationId: link.providerId,
                kind: 'ATTEMPT_CANCELLED',
                prior
            },
            ports
        );
        if (outcome !== 'CONFIRMED' && outcome !== 'ALREADY_CANCELLED')
            logger.warn(
                { subscriptionId: candidate.subscription.id, outcome },
                'Cancelled authorization will be retried by the sweep'
            );
    }
    // HOS-2344: the succession is over, as in S3 — re-evaluate what S19 retained on the predecessor.
    if (predecessorId !== null)
        await reevaluateRetainedPayments(
            { predecessorId },
            {
                provider: ports.provider,
                clock: ports.clock,
                ...(ports.billingFacts ? { billingFacts: ports.billingFacts } : {}),
                ...ports.retainedPayments
            }
        );
    return { subscriptionId: input.subscriptionId, outcome: 'ABANDONED' };
}

/**
 * Reads the attempt's authorization before S40 decides (AC-4 of HOS-2767 relies on it): only an
 * authorization the provider still holds as `pending` (or already `cancelled`) may be abandoned.
 * One the payer already authorized, or any other state, is refused with `COMMITMENT_TAKEN`.
 *
 * @param input.candidate - The pending row being cancelled
 * @param input.link - Its provider link
 * @returns The fresh read, the act it was taken for (reused by the provider cancellation) and the
 * status that read asserted
 */
async function readCancellableAuthorization(
    input: {
        readonly candidate: NonNullable<Awaited<ReturnType<typeof findPendingAttemptById>>>;
        readonly link: { readonly providerId: string };
    },
    ports: { readonly provider: PaymentProvider; readonly clock: Clock }
) {
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readAuthorization({ authorizationId: input.link.providerId });
    const { snapshot } = assertFreshForAct({ read, act });
    if (snapshot.reference !== input.candidate.subscription.id) {
        logger.error(
            { subscriptionId: input.candidate.subscription.id },
            'Cancellation read reference did not match the subscription'
        );
        throw commitmentTaken();
    }
    if (snapshot.status !== 'pending' && snapshot.status !== 'cancelled') throw commitmentTaken();
    return { read, act, status: snapshot.status };
}
