/**
 * Staff ends an active agreement, now or at the end of the paid period (HOS-3389, AC-8.8).
 * `SCHEDULED` is the existing S11; `IMMEDIATE` is S52: written first, the preapproval cancelled
 * after the commit, so a failed call leaves a dead payer with a pending cancellation (the sweep
 * retries it) and never a live payer without one. A MANUAL payer has nothing at the provider:
 * its open installment is closed as `DECLARED_UNPAID` in the same transaction, with no decision
 * and no call (HOS-3416, AC-12.34). No refund is read or created (D14).
 *
 * @module services/billing/agreement/end-agreement.service
 */
import {
    agreements,
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    providerLinks,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { Actor } from '../../../types';
import { emitBillingFact } from '../facts/billing-fact-sink.ts';
import { cancelOurAuthorization } from '../reconciliation/cancel-our-authorization.ts';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision.ts';
import {
    type CancelActiveSubscriptionPorts,
    type CancelActiveSubscriptionResult,
    cancelActiveSubscription
} from '../subscription/cancel-active-subscription.service.ts';
import { closeAwaitingManualInstallmentsInTx } from '../subscription/manual-installment-close.ts';
import { type AgreementEndMode, resolveAgreementEndModes } from './agreement-end-modes.ts';
import {
    agreementEndModeNotAvailable,
    agreementNotFound,
    agreementNotLive
} from './agreement-errors.ts';
import { lockAgreementScope, lockAgreementScopeWithCustomer } from './agreement-scope-lock.ts';
import {
    assertAgreementStaffAccess,
    assertNotOwnAgreement
} from './assert-agreement-staff-access.ts';
import { cancelAgreementPayerInTx } from './cancel-agreement-payer.ts';
import { emitAgreementCoverageChanges } from './emit-agreement-coverage-changes.ts';
import type { SubscriptionStatus } from './payer-transition.ts';

const logger = createLogger('end-agreement');

/** The ports of both modes: those of S11. */
export type EndAgreementPorts = CancelActiveSubscriptionPorts;

/** What the act did. */
export type EndAgreementResult =
    | { readonly mode: 'SCHEDULED'; readonly cancellation: CancelActiveSubscriptionResult }
    | {
          readonly mode: 'IMMEDIATE';
          readonly subscriptionId: string;
          /** Whether the preapproval is confirmed cancelled, pending, or there is none to tell. */
          readonly cancelCall: 'CONFIRMED' | 'PENDING' | 'NOT_APPLICABLE';
      };

/** The agreement, its live payer and the modes they allow, as read by `tx`. */
async function readEndState(tx: DrizzleClient, agreementId: string) {
    const [agreement] = await tx.select().from(agreements).where(eq(agreements.id, agreementId));
    if (!agreement) throw agreementNotFound();
    const versions = tx
        .select({ id: agreementVersions.id })
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, agreementId));
    const [payer] = await tx
        .select()
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.agreementVersionId, versions),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        );
    // One matrix for CARD and MANUAL.
    const allowedModes = resolveAgreementEndModes({
        agreementStatus: agreement.status,
        payerStatus: (payer?.status ?? null) as SubscriptionStatus | null
    });
    return { agreement, payer: payer ?? null, allowedModes };
}

/** Staff gate, existence and liveness, in that order. */
async function readForStaff(
    tx: DrizzleClient,
    input: { readonly actor: Actor; readonly agreementId: string }
) {
    assertAgreementStaffAccess({
        actor: input.actor,
        subject: { class: 'ACUERDO', payerSubscriptionId: null }
    });
    const state = await readEndState(tx, input.agreementId);
    assertNotOwnAgreement({ actor: input.actor, customerUserId: state.agreement.customerUserId });
    if (state.agreement.status === 'ENDED' || state.agreement.status === 'WITHDRAWN')
        throw agreementNotLive();
    return state;
}

/**
 * The modes staff can choose for one agreement. Reads only.
 *
 * @throws {ServiceError} 403, 404 or 409 `AGREEMENT_NOT_LIVE`
 */
export async function previewAgreementEndModes(input: {
    readonly actor: Actor;
    readonly agreementId: string;
}): Promise<{ readonly allowedModes: readonly AgreementEndMode[] }> {
    const { allowedModes } = await readForStaff(getDb(), input);
    return { allowedModes };
}

/** S52 in one transaction: locks, re-read, payer and children `CANCELLED`, agreement `ENDED`. */
async function writeImmediateEnd(
    input: { readonly actor: Actor; readonly agreementId: string },
    now: Date
) {
    const { actor, agreementId } = input;
    return getDb().transaction(async (tx) => {
        const { customerUserId } = await lockAgreementScopeWithCustomer({ tx, agreementId });
        const scopeLock = await lockAgreementScope({ tx, agreementId });
        // The payer row lock, after the aggregate's and before the children's.
        await tx
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.class, 'ACUERDO'),
                    inArray(
                        subscriptions.agreementVersionId,
                        tx
                            .select({ id: agreementVersions.id })
                            .from(agreementVersions)
                            .where(eq(agreementVersions.agreementId, agreementId))
                    )
                )
            )
            .orderBy(subscriptions.id)
            .for('update');
        const { payer, allowedModes } = await readForStaff(tx, input);
        if (!payer || !allowedModes.includes('IMMEDIATE'))
            throw agreementEndModeNotAvailable(allowedModes);
        await tx
            .update(subscriptions)
            .set({ status: 'CANCELLED', serviceEndsAt: now, updatedAt: now })
            .where(and(eq(subscriptions.id, payer.id), eq(subscriptions.status, payer.status)));
        // The installment sits after the payer and before the children in the lock order.
        await closeAwaitingManualInstallmentsInTx({ tx, subscriptionId: payer.id, now });
        const manual = payer.paymentMethod === 'MANUAL';
        const [link] = manual
            ? []
            : await tx
                  .select()
                  .from(providerLinks)
                  .where(eq(providerLinks.subscriptionId, payer.id))
                  .limit(1);
        if (link)
            await recordProviderCancellationDecided({
                subscriptionId: payer.id,
                transition: 'S52',
                decidedAt: now,
                actor: { type: 'admin', id: actor.id },
                correlationId: crypto.randomUUID(),
                changes: [{ field: 'status', old: payer.status, new: 'CANCELLED' }],
                tx
            });
        else if (!manual)
            logger.error({ subscriptionId: payer.id }, 'Card payer has no provider link');
        const agreement = await cancelAgreementPayerInTx({
            tx,
            payer,
            transition: { kind: 'CANCELLED', cause: 'STAFF_CANCELLED', scopeLock },
            notice: { kind: 'DIRECT_CANCELLATION' },
            now,
            onMismatch: 'FORCE',
            staffActorId: actor.id
        });
        return {
            subscriptionId: payer.id,
            userId: customerUserId,
            authorizationId: link?.providerId ?? null,
            agreement
        };
    });
}

/**
 * Ends an agreement in the chosen mode.
 *
 * @param input.actor - Staff with `BILLING_MANAGE_AGREEMENTS`, never the customer
 * @param input.agreementId - The agreement
 * @param input.mode - `SCHEDULED` or `IMMEDIATE`
 * @param ports - Provider, clock, notice, coverage and fact ports
 * @returns The S11 result, or what became of the provider cancellation
 * @throws {ServiceError} 403; 404; 409 `AGREEMENT_NOT_LIVE` or
 *   `AGREEMENT_END_MODE_NOT_AVAILABLE` with `details.allowedModes`; S11's own refusals
 */
export async function endAgreement(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly mode: AgreementEndMode;
    },
    ports: EndAgreementPorts
): Promise<EndAgreementResult> {
    const { payer, allowedModes } = await readForStaff(getDb(), input);
    if (!payer || !allowedModes.includes(input.mode))
        throw agreementEndModeNotAvailable(allowedModes);
    if (input.mode === 'SCHEDULED') {
        const cancellation = await cancelActiveSubscription(
            { actor: input.actor, subscriptionId: payer.id },
            ports
        );
        return { mode: 'SCHEDULED', cancellation };
    }
    const now = ports.clock.now();
    const committed = await writeImmediateEnd(input, now);
    const { subscriptionId, userId, authorizationId, agreement } = committed;
    emitBillingFact({
        sink: ports.billingFacts,
        fact: {
            kind: 'SUBSCRIPTION_CANCELLED',
            userId,
            subscriptionId,
            subscriptionClass: 'ACUERDO',
            ...agreement.lines,
            actorKind: 'ADMIN',
            occurredAt: now,
            cancelledBy: 'ADMIN',
            path: 'AGREEMENT_ENDED',
            wasScheduled: payer.status === 'CANCEL_SCHEDULED'
        }
    });
    await emitAgreementCoverageChanges(
        { userId, verticals: agreement.changedVerticals },
        ports.coverageNotices
    );
    let cancelCall: 'CONFIRMED' | 'PENDING' | 'NOT_APPLICABLE' = 'NOT_APPLICABLE';
    if (authorizationId) {
        cancelCall = 'PENDING';
        try {
            const { outcome } = await cancelOurAuthorization(
                { subscriptionId, userId, authorizationId, kind: 'DIRECT_CANCELLATION' },
                ports
            );
            if (outcome === 'CONFIRMED' || outcome === 'ALREADY_CANCELLED')
                cancelCall = 'CONFIRMED';
        } catch (error) {
            // The decision is recorded: the sweep retries the call.
            logger.error({ subscriptionId, error }, 'S52 provider cancellation failed');
        }
    }
    return { mode: 'IMMEDIATE', subscriptionId, cancelCall };
}
