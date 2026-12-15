import {
    coveredPeriods,
    eq,
    payments,
    referrals,
    refunds,
    type SelectReferral,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { applyExecutedRefund } from '../../../src/services/billing/payment/apply-executed-refund.service.js';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { createChargebackDetection } from '../../../src/services/billing/reconciliation/chargeback/chargeback-detection.js';
import { qualifyReferralOnCredit } from '../../../src/services/billing/referral/referral-qualification.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { paymentFixture } from './support/payment-fixtures.js';

afterAll(closeServiceTestPool);

type Fixture = Awaited<ReturnType<typeof paymentFixture>>;

async function insertUser(label: string): Promise<string> {
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `${label}-${crypto.randomUUID()}@example.test`,
            displayName: label,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('user missing');
    return user.id;
}

async function referRefereeOf(fixture: Fixture): Promise<string> {
    const referrerUserId = await insertUser('referrer');
    const [referral] = await getServiceTestDb()
        .insert(referrals)
        .values({
            referrerUserId,
            refereeUserId: fixture.user.id,
            code: 'ABCD2345',
            status: 'SIGNED_UP'
        })
        .returning({ id: referrals.id });
    if (!referral) throw new Error('referral missing');
    return referral.id;
}

async function pendingPayment(fixture: Fixture, subscriptionId?: string): Promise<string> {
    const [payment] = await getServiceTestDb()
        .insert(payments)
        .values({
            subscriptionId: subscriptionId ?? fixture.started.subscriptionId,
            amount: 250000,
            currency: 'ARS',
            status: 'PENDING',
            provider: fixture.link.provider,
            providerFactId: `referral-${crypto.randomUUID()}`,
            factAt: fixture.clock.now()
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('payment missing');
    return payment.id;
}

async function credit(fixture: Fixture, paymentId: string) {
    return creditPayment(
        { paymentId, chargeCreatedAt: fixture.clock.now() },
        { clock: fixture.clock }
    );
}

async function readReferral(referralId: string): Promise<SelectReferral> {
    const [row] = await getServiceTestDb()
        .select()
        .from(referrals)
        .where(eq(referrals.id, referralId));
    if (!row) throw new Error('referral row missing');
    return row;
}

async function executedRefund(paymentId: string, amount: number): Promise<string> {
    const [refund] = await getServiceTestDb()
        .insert(refunds)
        .values({
            paymentId,
            amount,
            reason: 'CUSTOMER_REQUEST',
            status: 'EXECUTED',
            executedVia: 'EXTERNAL',
            executedAt: new Date()
        })
        .returning({ id: refunds.id });
    if (!refund) throw new Error('refund missing');
    return refund.id;
}

/** A cancelled PRINCIPAL subscription of the same user, created before the charged one. */
async function earlierSubscription(
    fixture: Fixture,
    options: { readonly paid: boolean }
): Promise<void> {
    const [current] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, fixture.started.subscriptionId));
    if (!current) throw new Error('current subscription missing');
    const [earlier] = await getServiceTestDb()
        .insert(subscriptions)
        .values({
            userId: fixture.user.id,
            vertical: current.vertical,
            planVersionId: current.planVersionId,
            billingOptionId: current.billingOptionId,
            paymentMethod: 'CARD',
            status: options.paid ? 'CANCELLED' : 'ABANDONED',
            class: 'PRINCIPAL',
            createdAt: new Date('2025-01-01T00:00:00.000Z')
        })
        .returning({ id: subscriptions.id });
    if (!earlier) throw new Error('earlier subscription missing');
    if (!options.paid) return;
    const [payment] = await getServiceTestDb()
        .insert(payments)
        .values({
            subscriptionId: earlier.id,
            amount: 250000,
            currency: 'ARS',
            status: 'SUCCEEDED',
            provider: fixture.link.provider,
            providerFactId: `earlier-${crypto.randomUUID()}`,
            factAt: new Date('2025-01-01T00:00:00.000Z')
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('earlier payment missing');
    await getServiceTestDb()
        .insert(coveredPeriods)
        .values({
            subscriptionId: earlier.id,
            periodStart: new Date('2025-01-01T00:00:00.000Z'),
            paymentId: payment.id,
            creditedAt: new Date('2025-01-01T00:00:00.000Z'),
            releasedAt: new Date('2025-02-01T00:00:00.000Z')
        });
}

describe('HOS-3057 referral qualification on the first credited charge (AC-8, AC-10)', () => {
    it('AC-8 moves a SIGNED_UP referral to QUALIFYING with the first charge, and a replay changes nothing', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const paymentId = await pendingPayment(fixture);

        // Act
        const first = await credit(fixture, paymentId);
        const afterFirst = await readReferral(referralId);
        fixture.clock.advance({ ms: 60_000 });
        const replay = await credit(fixture, paymentId);
        const replayDirect = await getServiceTestDb().transaction(async (tx) => {
            const [subscription] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, fixture.started.subscriptionId));
            return qualifyReferralOnCredit({
                tx,
                paymentId,
                subscription,
                isFirstCharge: true,
                creditedAt: fixture.clock.now()
            });
        });
        const afterReplay = await readReferral(referralId);

        // Assert
        expect(first.outcome).toBe('CREDITED');
        expect(afterFirst).toMatchObject({
            status: 'QUALIFYING',
            firstChargePaymentId: paymentId,
            voidedAt: null,
            voidedReason: null
        });
        expect(afterFirst.firstChargeAt?.toISOString()).toBe('2026-10-01T03:00:00.000Z');
        expect(replay.outcome).toBe('ALREADY_CREDITED');
        expect(replayDirect.decision).toEqual({ action: 'NONE', reason: 'ALREADY_RECORDED' });
        expect(afterReplay).toEqual(afterFirst);
    });

    it('AC-8 qualifies in the credit transaction: a rollback before commit leaves it SIGNED_UP', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const paymentId = await pendingPayment(fixture);

        // Act
        await expect(
            creditPayment(
                { paymentId, chargeCreatedAt: fixture.clock.now() },
                {
                    clock: fixture.clock,
                    beforeCommit: async () => {
                        throw new Error('rollback before commit');
                    }
                }
            )
        ).rejects.toThrow('rollback before commit');

        // Assert
        expect(await readReferral(referralId)).toMatchObject({
            status: 'SIGNED_UP',
            firstChargePaymentId: null
        });
    });

    it('a charge that is not the first changes nothing', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await credit(fixture, await pendingPayment(fixture));
        const referralId = await referRefereeOf(fixture);
        const second = await pendingPayment(fixture);

        // Act
        const result = await credit(fixture, second);

        // Assert
        expect(result.outcome).toBe('CREDITED');
        expect(await readReferral(referralId)).toMatchObject({
            status: 'SIGNED_UP',
            firstChargePaymentId: null
        });
    });

    it('a payer who was not referred is credited and no referral appears', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const paymentId = await pendingPayment(fixture);

        // Act
        const result = await credit(fixture, paymentId);
        const rows = await getServiceTestDb()
            .select()
            .from(referrals)
            .where(eq(referrals.refereeUserId, fixture.user.id));

        // Assert
        expect(result.outcome).toBe('CREDITED');
        expect(rows).toEqual([]);
    });

    it('AC-10 voids PRIOR_SUBSCRIBER when the payer had a paid subscription before', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await earlierSubscription(fixture, { paid: true });
        const referralId = await referRefereeOf(fixture);
        const paymentId = await pendingPayment(fixture);

        // Act
        await credit(fixture, paymentId);

        // Assert
        const referral = await readReferral(referralId);
        expect(referral).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'PRIOR_SUBSCRIBER',
            voidedBy: null,
            firstChargePaymentId: paymentId
        });
        expect(referral.voidedAt?.toISOString()).toBe('2026-10-01T03:00:00.000Z');
    });

    it('an abandoned earlier checkout (never charged) does not make the payer a prior subscriber', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await earlierSubscription(fixture, { paid: false });
        const referralId = await referRefereeOf(fixture);

        // Act
        await credit(fixture, await pendingPayment(fixture));

        // Assert
        expect(await readReferral(referralId)).toMatchObject({ status: 'QUALIFYING' });
    });
});

describe('HOS-3057 referral void on refund or chargeback of the first charge (AC-9)', () => {
    async function qualifiedReferee() {
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const paymentId = await pendingPayment(fixture);
        await credit(fixture, paymentId);
        expect((await readReferral(referralId)).status).toBe('QUALIFYING');
        return { fixture, referralId, paymentId };
    }

    it('an executed refund before the hold voids it REFUNDED', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const refundId = await executedRefund(paymentId, 1000);
        fixture.clock.advance({ ms: 3_600_000 });

        // Act
        const applied = await applyExecutedRefund({ refundId }, { clock: fixture.clock });

        // Assert
        expect(applied.outcome).toBe('P4');
        const referral = await readReferral(referralId);
        expect(referral).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'REFUNDED',
            voidedBy: null,
            firstChargePaymentId: paymentId
        });
        expect(referral.voidedAt?.toISOString()).toBe('2026-10-01T04:00:00.000Z');
    });

    it('a registered chargeback before the hold voids it CHARGEBACK, and a second read changes nothing', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const detection = createChargebackDetection({
            markPayments: createPaymentReconciliationMarkPayments(fixture.clock),
            clock: fixture.clock
        });
        const read = {
            payment: {
                id: paymentId,
                subscriptionId: fixture.started.subscriptionId,
                status: 'SUCCEEDED'
            },
            actor: 'job' as const,
            correlationId: crypto.randomUUID()
        };

        // Act
        const first = await detection.detect(read);
        const afterFirst = await readReferral(referralId);
        fixture.clock.advance({ ms: 60_000 });
        const second = await detection.detect({ ...read, correlationId: crypto.randomUUID() });

        // Assert
        expect(first.outcome).toBe('MARKED');
        expect(afterFirst).toMatchObject({ status: 'VOIDED', voidedReason: 'CHARGEBACK' });
        expect(second.outcome).toBe('ALREADY_MARKED');
        expect(await readReferral(referralId)).toEqual(afterFirst);
    });

    it('a refund after the referral is QUALIFIED leaves it unchanged', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        await getServiceTestDb()
            .update(referrals)
            .set({ status: 'QUALIFIED', qualifiedAt: fixture.clock.now() })
            .where(eq(referrals.id, referralId));
        const before = await readReferral(referralId);
        const refundId = await executedRefund(paymentId, 250000);

        // Act
        const applied = await applyExecutedRefund({ refundId }, { clock: fixture.clock });

        // Assert
        expect(applied.outcome).toBe('P3');
        expect(await readReferral(referralId)).toEqual(before);
    });

    it('a refund of a payment that qualified nobody touches no referral', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const paymentId = await pendingPayment(fixture);
        await credit(fixture, paymentId);
        const refundId = await executedRefund(paymentId, 1000);

        // Act
        const applied = await applyExecutedRefund({ refundId }, { clock: fixture.clock });

        // Assert
        expect(applied.outcome).toBe('P4');
    });
});
