// HOS-3565 (A2.29): a payment and the end of the same suspended agreement, in both orders, through
// the real cancellation (S11, S23, S36) and chargeback (S6) services.
import {
    and,
    asc,
    eq,
    isNull,
    payments,
    reconciliationMarkPayments,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { createChargebackDetection } from '../../../src/services/billing/reconciliation/chargeback/chargeback-detection.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { reactivateSuspendedOnCreditedPayment } from '../../../src/services/billing/subscription/reactivate-suspended.service.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { suspendForChargeback } from '../../../src/services/billing/subscription/suspend-for-chargeback.service.js';
import type { Actor } from '../../../src/types/index.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { noAddonPorts, ownerActor, staffActor } from './support/agreement-cancel-fixtures.js';
import { consistencyFindings } from './support/agreement-consistency-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    rejectedCycle,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    creditedSuspendedAgreement,
    heldTransaction,
    statusesOf,
    suspendedAgreement
} from './support/agreement-suspended-fixtures.js';
import { liftedMarkColumns } from './support/lifted-mark-columns.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const all = (status: string) => Array(4).fill(status);

type Suspended = Awaited<ReturnType<typeof suspendedAgreement>>;
const actorOf = async (s: Suspended, by: 'CUSTOMER' | 'STAFF') =>
    by === 'CUSTOMER' ? ownerActor(s.f.userId) : staffActor();

/** The real cancellation of a suspended agreement (S23), as its customer or as staff. */
const cancelSuspended = (s: Suspended, actor: Actor) =>
    cancelDirectSubscription(
        { actor, subscriptionId: s.f.payerId },
        { ...s.ports, ...noAddonPorts }
    );

/** The real chargeback suspension (S6) of the agreement by one of its payments. */
const suspendByChargeback = (s: Suspended, paymentId: string) =>
    suspendForChargeback(
        { subscriptionId: s.f.payerId, paymentId, occurrenceId: `chargeback:${paymentId}` },
        { ...s.ports, ...noAddonPorts }
    );

const recoveredOf = (s: Suspended) => s.facts.filter((fact) => fact.kind === 'RECOVERED');
const findingsOf = (s: Suspended) => consistencyFindings({ ...s.f, now: s.f.clock.now() });

/** Holds the payer's row, so the acts started meanwhile queue on it in the order they arrive. */
const holdPayer = (payerId: string) =>
    heldTransaction((tx) =>
        tx.select().from(subscriptions).where(eq(subscriptions.id, payerId)).for('update')
    );

describe.each(['CUSTOMER', 'STAFF'] as const)('an agreement cancelled by %s', (by) => {
    it('before the payment: the payment is recorded and nobody returns', async () => {
        // Arrange
        const s = await suspendedAgreement({ cancelAuthorization: false });
        const cancelled = await cancelSuspended(s, await actorOf(s, by));
        expect(cancelled).toMatchObject({ outcome: 'CANCELLED', cancelCall: 'SENT' });
        const paidBefore = await paymentsOf(s.f.payerId);
        s.coverage.length = 0;
        s.approveRetry();

        // Act
        await s.notice();

        // Assert
        const state = await agreementState(s.f);
        expect(statusesOf(state)).toEqual(all('CANCELLED'));
        expect(state.agreement).toBe('ENDED');
        expect(await paymentsOf(s.f.payerId)).toBe(paidBefore + 1);
        expect(recoveredOf(s)).toEqual([]);
        expect(s.coverage).toEqual([]);
        expect(await findingsOf(s)).toEqual([]);
    });

    it('while the payment waits for the row: the payment loses the race', async () => {
        // Arrange
        const s = await creditedSuspendedAgreement();
        const actor = await actorOf(s, by);
        const held = await holdPayer(s.f.payerId);
        const cancellation = cancelSuspended(s, actor);
        await waitForLockWaiters(1);
        const reactivation = s.s7();
        await waitForLockWaiters(2);

        // Act
        await held.release();

        // Assert
        expect(await cancellation).toMatchObject({ outcome: 'CANCELLED' });
        expect(await reactivation).toMatchObject({
            outcome: 'NOT_APPLICABLE',
            reason: 'LOST_RACE'
        });
        expect(statusesOf(await agreementState(s.f))).toEqual(all('CANCELLED'));
        expect(recoveredOf(s)).toEqual([]);
        expect(await findingsOf(s)).toEqual([]);
    });

    it('while it waits for the payment: the agreement returns and the cancellation is refused', async () => {
        // Arrange
        const s = await creditedSuspendedAgreement();
        const actor = await actorOf(s, by);
        const held = await holdPayer(s.f.payerId);
        const reactivation = s.s7();
        await waitForLockWaiters(1);
        const cancellation = cancelSuspended(s, actor).catch((error: unknown) => error);
        await waitForLockWaiters(2);

        // Act
        await held.release();

        // Assert
        expect(await reactivation).toMatchObject({ outcome: 'REACTIVATED' });
        expect(await cancellation).toMatchObject({ reason: 'CANCELLATION_STATE_NOT_ALLOWED' });
        const state = await agreementState(s.f);
        expect(statusesOf(state)).toEqual(all('ACTIVE'));
        expect(state.agreement).toBe('ACTIVE');
        expect(s.facts.map((fact) => fact.kind)).toEqual(['RECOVERED']);
        expect(await findingsOf(s)).toEqual([]);
    });

    it('after the payment returned it: its end is scheduled and the repeated notice undoes nothing', async () => {
        // Arrange
        const s = await suspendedAgreement({ cancelAuthorization: false });
        s.approveRetry();
        await s.notice();
        expect(statusesOf(await agreementState(s.f))).toEqual(all('ACTIVE'));
        const scheduled = await cancelActiveSubscription(
            { actor: await actorOf(s, by), subscriptionId: s.f.payerId },
            { ...s.ports, ...noAddonPorts }
        );
        expect(scheduled).toMatchObject({ outcome: 'SCHEDULED', basis: 'PAID_PERIOD' });

        // Act
        await s.notice();

        // Assert
        const state = await agreementState(s.f);
        expect(statusesOf(state)).toEqual(all('CANCEL_SCHEDULED'));
        expect(state.agreement).toBe('ACTIVE');
        expect(recoveredOf(s)).toHaveLength(1);
        expect(await findingsOf(s)).toEqual([]);
    });
});

it('an agreement revoked after its payment returned it ends whole and is not revived', async () => {
    // Arrange
    const s = await suspendedAgreement({ cancelAuthorization: false });
    s.approveRetry();
    await s.notice();
    await revokeSubscription(
        { actor: await staffActor(), subscriptionId: s.f.payerId },
        { ...s.ports, ...noAddonPorts }
    );

    // Act
    await s.notice();

    // Assert
    const state = await agreementState(s.f);
    expect(statusesOf(state)).toEqual(all('CANCELLED'));
    expect(state.agreement).toBe('ENDED');
    expect(state.losses).toHaveLength(3);
    expect(recoveredOf(s)).toHaveLength(1);
    expect(await findingsOf(s)).toEqual([]);
});

async function paymentsOf(subscriptionId: string): Promise<number> {
    const rows = await getServiceTestDb()
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.subscriptionId, subscriptionId), eq(payments.status, 'SUCCEEDED')));
    return rows.length;
}

describe('an agreement suspended by a chargeback', () => {
    it('does not return with the disputed payment, which S6 anchored as already paid', async () => {
        // Arrange: a paid month, its chargeback detected and written by the real code.
        const db = getServiceTestDb();
        const f = await linkedAgreement({
            lines: [{ vertical: 'venue' }, { vertical: 'accommodation' }, { vertical: 'partner' }]
        });
        const recording = recordingPorts(f);
        const { chargeId } = await creditedCharge(f, recording.ports);
        const [payment] = await db
            .select()
            .from(payments)
            .where(eq(payments.providerFactId, chargeId));
        if (!payment) throw new Error('Payment missing');
        await f.provider.chargeBack({ chargeId });
        f.clock.advance({ ms: 3_600_000 });
        const markPayments = createPaymentReconciliationMarkPayments(f.clock);
        const detected = await createChargebackDetection({ markPayments, clock: f.clock }).detect({
            payment,
            actor: 'provider',
            correlationId: crypto.randomUUID()
        });
        expect(detected.outcome).toBe('MARKED');
        const now = f.clock.now();
        const suspended = await suspendForChargeback(
            {
                subscriptionId: f.payerId,
                paymentId: payment.id,
                occurrenceId: `chargeback:${payment.id}`
            },
            { ...recording.ports, ...noAddonPorts }
        );
        expect(suspended.outcome).toBe('SUSPENDED');
        const { payer } = await agreementState(f);
        expect(payer.graceStartedAt).toEqual(now);
        recording.facts.length = 0;
        recording.coverage.length = 0;

        try {
            // Act: the sweep retries S7 on the payment, and the notice reads the charge again.
            const retried = await reactivateSuspendedOnCreditedPayment(
                { paymentId: payment.id },
                recording.ports
            );
            const reread = await recordChargeFact(
                { chargeId },
                { ...recording.ports, markPayments }
            );

            // Assert
            expect(retried).toMatchObject({ outcome: 'CONDITION_FAILED', failedCondition: 4 });
            expect(reread.outcome).toBe('CHARGEBACK_DETECTED');
            const state = await agreementState(f);
            expect(statusesOf(state)).toEqual(all('SUSPENDED'));
            expect(state.marks.map((mark) => mark.reason)).toEqual(['CONTRACARGO']);
            expect(recording.facts).toEqual([]);
            expect(recording.coverage).toEqual([]);
        } finally {
            await db
                .update(reconciliationMarkPayments)
                .set({ resolvedAt: new Date() })
                .where(eq(reconciliationMarkPayments.paymentId, payment.id));
            await db
                .update(reconciliationMarks)
                .set(liftedMarkColumns({ liftedAt: new Date(), liftedBy: f.userId }))
                .where(
                    and(
                        eq(reconciliationMarks.subscriptionId, f.payerId),
                        isNull(reconciliationMarks.liftedAt)
                    )
                );
        }
    });

    it('before the payment of a later month: that month returns it until its paid end', async () => {
        // Arrange: month 1 is disputed while month 2, rejected, is still being retried.
        const s = await rejectedCycle({ approveOnAttempt: 2 });
        await s.notice();
        await s.f.provider.chargeBack({ chargeId: await firstChargeOf(s.f.payerId) });
        s.f.clock.advance({ ms: 3_600_000 });
        const suspended = await suspendByChargeback(s, await firstPaymentOf(s.f.payerId));
        expect(suspended).toMatchObject({ outcome: 'SUSPENDED', cancelCall: 'SENT' });
        s.facts.length = 0;
        s.approveRetry();

        // Act
        const result = await s.notice();

        // Assert
        expect(result).toMatchObject({
            reactivation: { outcome: 'REACTIVATED', destination: 'CANCEL_SCHEDULED' }
        });
        expect(statusesOf(await agreementState(s.f))).toEqual(all('CANCEL_SCHEDULED'));
        expect(recoveredOf(s)).toHaveLength(1);
        expect(await findingsOf(s)).toEqual([]);
    });

    it('while its payment returns it: the chargeback finds no origin and its retry suspends it', async () => {
        // Arrange
        const s = await creditedSuspendedAgreement();
        await s.f.provider.chargeBack({ chargeId: s.chargeId });
        const held = await holdPayer(s.f.payerId);
        const reactivation = s.s7();
        await waitForLockWaiters(1);

        // Act
        const early = await suspendByChargeback(s, s.paymentId);
        await held.release();
        const returned = await reactivation;
        s.f.clock.advance({ ms: 3_600_000 });
        const retried = await suspendByChargeback(s, s.paymentId);

        // Assert
        expect(early).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_IN_ORIGIN' });
        expect(returned).toMatchObject({ outcome: 'REACTIVATED' });
        expect(retried).toMatchObject({ outcome: 'SUSPENDED' });
        expect(await s.s7()).toMatchObject({ outcome: 'CONDITION_FAILED', failedCondition: 4 });
        expect(statusesOf(await agreementState(s.f))).toEqual(all('SUSPENDED'));
        expect(recoveredOf(s)).toHaveLength(1);
        expect(await findingsOf(s)).toEqual([]);
    });
});

/** The first credited payment of a subscription. */
async function firstPayment(subscriptionId: string) {
    const [payment] = await getServiceTestDb()
        .select()
        .from(payments)
        .where(and(eq(payments.subscriptionId, subscriptionId), eq(payments.status, 'SUCCEEDED')))
        .orderBy(asc(payments.factAt));
    if (!payment) throw new Error('Credited payment missing');
    return payment;
}
const firstPaymentOf = async (id: string) => (await firstPayment(id)).id;
const firstChargeOf = async (id: string) => (await firstPayment(id)).providerFactId;
