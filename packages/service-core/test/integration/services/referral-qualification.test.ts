import { eq, payments, referrals, sql, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { qualifyReferralOnCredit } from '../../../src/services/billing/referral/referral-qualification.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { paymentFixture } from './support/payment-fixtures.js';
import {
    credit,
    earlierSubscription,
    pendingPayment,
    readReferral,
    referRefereeOf
} from './support/referral-fixtures.js';

afterAll(closeServiceTestPool);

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

    it('H1: a failing qualification (a database error) never blocks the credit', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const paymentId = await pendingPayment(fixture);

        // Act
        const result = await creditPayment(
            { paymentId, chargeCreatedAt: fixture.clock.now() },
            {
                clock: fixture.clock,
                referralQualification: {
                    qualifyOnCredit: async ({ tx }) => {
                        await tx.execute(sql`SELECT 1 / 0`);
                        throw new Error('unreachable');
                    }
                }
            }
        );

        // Assert
        expect(result.outcome).toBe('CREDITED');
        const [payment] = await getServiceTestDb()
            .select({ status: payments.status })
            .from(payments)
            .where(eq(payments.id, paymentId));
        expect(payment?.status).toBe('SUCCEEDED');
        expect(await readReferral(referralId)).toMatchObject({
            status: 'SIGNED_UP',
            firstChargePaymentId: null
        });
    });

    it('a charge that is not the first changes nothing (referral exists before the first charge)', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const first = await pendingPayment(fixture);
        await credit(fixture, first);
        const qualified = await readReferral(referralId);
        fixture.clock.advance({ ms: 86_400_000 });
        const second = await pendingPayment(fixture);

        // Act
        const result = await credit(fixture, second);

        // Assert
        expect(result.outcome).toBe('CREDITED');
        expect(qualified).toMatchObject({ status: 'QUALIFYING', firstChargePaymentId: first });
        expect(await readReferral(referralId)).toEqual(qualified);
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

    it('a charge of a subscription that is not PRINCIPAL answers NOT_PRINCIPAL and changes nothing', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const paymentId = await pendingPayment(fixture);

        // Act
        const result = await getServiceTestDb().transaction((tx) =>
            qualifyReferralOnCredit({
                tx,
                paymentId,
                subscription: {
                    id: fixture.started.subscriptionId,
                    userId: fixture.user.id,
                    class: 'COMPLEMENTO'
                },
                isFirstCharge: true,
                creditedAt: fixture.clock.now()
            })
        );

        // Assert
        expect(result.decision).toEqual({ action: 'NONE', reason: 'NOT_PRINCIPAL' });
        expect(await readReferral(referralId)).toMatchObject({ status: 'SIGNED_UP' });
    });

    it('AC-10 voids PRIOR_SUBSCRIBER when the payer had a subscription paid by card before', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await earlierSubscription(fixture, { paidBy: 'PROVIDER' });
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

    it('M1 scenario B: an earlier subscription paid by bank transfer does not make the payer a prior subscriber', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await earlierSubscription(fixture, { paidBy: 'MANUAL' });
        const referralId = await referRefereeOf(fixture);

        // Act
        await credit(fixture, await pendingPayment(fixture));

        // Assert
        expect(await readReferral(referralId)).toMatchObject({
            status: 'QUALIFYING',
            voidedReason: null
        });
    });

    it('an abandoned earlier checkout (never charged) does not make the payer a prior subscriber', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await earlierSubscription(fixture, { paidBy: 'NONE' });
        const referralId = await referRefereeOf(fixture);

        // Act
        await credit(fixture, await pendingPayment(fixture));

        // Assert
        expect(await readReferral(referralId)).toMatchObject({ status: 'QUALIFYING' });
    });
});
