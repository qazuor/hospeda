// HOS-3565 (A2.29): a payment and the end of the same suspended agreement, in both orders.
// The customer's and the staff's cancellation services take a payer from A2.31/A2.33 on; here the
// ending is the shared write they run: scope lock, payer, then `propagatePayerTransition`.
import {
    and,
    type DrizzleClient,
    eq,
    isNull,
    payments,
    reconciliationMarkPayments,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { lockAgreementScopeForPayer } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.js';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { createChargebackDetection } from '../../../src/services/billing/reconciliation/chargeback/chargeback-detection.js';
import { reactivateSuspendedOnCreditedPayment } from '../../../src/services/billing/subscription/reactivate-suspended.service.js';
import { writeChargebackSuspension } from '../../../src/services/billing/subscription/suspend-for-chargeback-write.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { orphanPorts } from './support/addon-orphan-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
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

/** Ends the agreement now, as its customer or as staff. */
async function endAgreement(
    tx: DrizzleClient,
    input: { readonly payerId: string; readonly by: 'CUSTOMER' | 'STAFF'; readonly now: Date }
) {
    const { payerId, by, now } = input;
    const scopeLock = await lockAgreementScopeForPayer({ tx, payerSubscriptionId: payerId });
    if (!scopeLock) throw new Error('Agreement payer expected');
    const [payer] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, payerId))
        .for('update');
    await tx
        .update(subscriptions)
        .set({ status: 'CANCELLED', serviceEndsAt: now, updatedAt: now })
        .where(eq(subscriptions.id, payerId));
    await propagatePayerTransition({
        tx,
        payerSubscriptionId: payerId,
        payerPreviousStatus: payer?.status as 'SUSPENDED' | 'ACTIVE',
        now,
        ...(by === 'STAFF'
            ? {
                  transition: { kind: 'CANCELLED', cause: 'STAFF_CANCELLED', scopeLock },
                  onMismatch: 'FORCE',
                  actorId: crypto.randomUUID()
              }
            : {
                  transition: { kind: 'CANCELLED', cause: 'CUSTOMER_CANCELLED', scopeLock },
                  onMismatch: 'MARK'
              })
    });
}

describe.each(['CUSTOMER', 'STAFF'] as const)('an agreement ended by %s', (by) => {
    it('before the payment: the payment is recorded and nobody returns', async () => {
        // Arrange
        const s = await suspendedAgreement({ cancelAuthorization: false });
        const now = s.f.clock.now();
        await getServiceTestDb().transaction((tx) =>
            endAgreement(tx, { payerId: s.f.payerId, by, now })
        );
        const paidBefore = await paymentsOf(s.f.payerId);
        s.approveRetry();

        // Act
        await s.notice();

        // Assert
        const state = await agreementState(s.f);
        expect(statusesOf(state)).toEqual(all('CANCELLED'));
        expect(state.agreement).toBe('ENDED');
        expect(await paymentsOf(s.f.payerId)).toBe(paidBefore + 1);
        expect(s.facts.filter((fact) => fact.kind === 'RECOVERED')).toEqual([]);
        expect(s.coverage).toEqual([]);
    });

    it('while the payment waits for the row: the payment loses the race', async () => {
        const s = await creditedSuspendedAgreement();
        const held = await heldTransaction((tx) =>
            endAgreement(tx, { payerId: s.f.payerId, by, now: s.f.clock.now() })
        );
        const reactivation = s.s7();
        await waitForLockWaiters(1);
        await held.release();

        expect(await reactivation).toMatchObject({
            outcome: 'NOT_APPLICABLE',
            reason: 'LOST_RACE'
        });
        expect(statusesOf(await agreementState(s.f))).toEqual(all('CANCELLED'));
        expect(s.facts).toEqual([]);
        expect(s.coverage).toEqual([]);
    });

    it('after the payment returned it: it ends whole and the repeated notice revives nobody', async () => {
        const s = await suspendedAgreement({ cancelAuthorization: false });
        s.approveRetry();
        await s.notice();
        expect(statusesOf(await agreementState(s.f))).toEqual(all('ACTIVE'));
        await getServiceTestDb().transaction((tx) =>
            endAgreement(tx, { payerId: s.f.payerId, by, now: s.f.clock.now() })
        );

        await s.notice();

        const state = await agreementState(s.f);
        expect(statusesOf(state)).toEqual(all('CANCELLED'));
        expect(state.agreement).toBe('ENDED');
        expect(state.losses).toHaveLength(3);
        expect(s.facts.filter((fact) => fact.kind === 'RECOVERED')).toHaveLength(1);
    });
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
        const written = await writeChargebackSuspension({
            subscriptionId: f.payerId,
            origin: 'ACTIVE',
            now,
            readAt: now,
            clock: f.clock,
            orphanhood: orphanPorts(db).ports
        });
        expect(written.kind).toBe('SUSPENDED');
        // A2.28 moves this into the writer; there it finds the children suspended and does nothing.
        await db.transaction((tx) =>
            propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'SUSPENDED', cause: 'CHARGEBACK' },
                now,
                onMismatch: 'MARK'
            })
        );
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
});
