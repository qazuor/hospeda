import { sql } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { applyExecutedRefund } from '../../../src/services/billing/payment/apply-executed-refund.service.js';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { createChargebackDetection } from '../../../src/services/billing/reconciliation/chargeback/chargeback-detection.js';
import type { ReferralQualification } from '../../../src/services/billing/referral/referral-qualification.service.js';
import { sweepReferrals } from '../../../src/services/billing/referral/referral-reward-engine.service.js';
import type { ReferralPaymentVoid } from '../../../src/services/billing/referral/referral-void.service.js';
import { closeServiceTestPool } from './helpers.js';
import { paymentFixture } from './support/payment-fixtures.js';
import {
    credit,
    DAY_MS,
    earlierSubscription,
    executedRefund,
    type Fixture,
    insertUser,
    pendingPayment,
    setReferralProgram
} from './support/referral-fixtures.js';
import {
    enginePorts,
    ensureSystemUser,
    referFixtureUser,
    referralRow,
    retireOpenReferrals
} from './support/referral-reward-fixtures.js';

afterAll(closeServiceTestPool);

const HOLD_DAYS = 30;

beforeEach(async () => {
    await setReferralProgram({ holdDays: HOLD_DAYS });
    await ensureSystemUser();
    await retireOpenReferrals();
});

/** A referral step that fails inside its savepoint: the HOS-3057 isolation swallows it. */
const failingQualification: ReferralQualification = {
    qualifyOnCredit: async ({ tx }) => {
        await tx.execute(sql`SELECT 1 / 0`);
        throw new Error('unreachable');
    }
};
const failingVoid: ReferralPaymentVoid = {
    voidForPayment: async ({ tx }) => {
        await tx.execute(sql`SELECT 1 / 0`);
        throw new Error('unreachable');
    }
};

async function referredFixture(): Promise<{ fixture: Fixture; referralId: string }> {
    const fixture = await paymentFixture();
    const referralId = await referFixtureUser({
        referrerUserId: await insertUser('referrer'),
        refereeUserId: fixture.user.id
    });
    return { fixture, referralId };
}

/** Credits the first charge with the qualification step failing (lost). */
async function creditLosingQualification(fixture: Fixture): Promise<string> {
    const paymentId = await pendingPayment(fixture);
    await creditPayment(
        { paymentId, chargeCreatedAt: fixture.clock.now() },
        { clock: fixture.clock, referralQualification: failingQualification }
    );
    return paymentId;
}

describe('HOS-3060 reconciliation: lost qualifications (HOS-3057 H1)', () => {
    it('qualifies a SIGNED_UP referral whose referee already has a credited first charge', async () => {
        // Arrange
        const { fixture, referralId } = await referredFixture();
        const creditedAt = fixture.clock.now();
        const paymentId = await creditLosingQualification(fixture);
        expect((await referralRow(referralId)).status).toBe('SIGNED_UP');
        fixture.clock.advance({ ms: DAY_MS });

        // Act
        const summary = await sweepReferrals({}, enginePorts({ clock: fixture.clock }));

        // Assert: the credit instant is the first charge, as P1 would have stored it.
        expect(summary.qualificationsRepaired).toBe(1);
        expect(await referralRow(referralId)).toMatchObject({
            status: 'QUALIFYING',
            firstChargePaymentId: paymentId,
            firstChargeAt: creditedAt
        });
    });

    it('repairs into PRIOR_SUBSCRIBER when another subscription was paid before', async () => {
        const { fixture, referralId } = await referredFixture();
        await earlierSubscription(fixture, { paidBy: 'PROVIDER' });
        await creditLosingQualification(fixture);
        const summary = await sweepReferrals({}, enginePorts({ clock: fixture.clock }));
        expect(summary.voidedPriorSubscriber).toBe(1);
        expect(await referralRow(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'PRIOR_SUBSCRIBER'
        });
    });

    it('a repaired qualification then honors the hold by time', async () => {
        const { fixture, referralId } = await referredFixture();
        await creditLosingQualification(fixture);
        fixture.clock.advance({ ms: HOLD_DAYS * DAY_MS });
        await sweepReferrals({}, enginePorts({ clock: fixture.clock }));
        expect((await referralRow(referralId)).status).toBe('QUALIFIED');
    });
});

describe('HOS-3060 reconciliation: lost voids (HOS-3057 H1)', () => {
    async function qualifying() {
        const { fixture, referralId } = await referredFixture();
        const paymentId = await pendingPayment(fixture);
        await credit(fixture, paymentId);
        expect((await referralRow(referralId)).status).toBe('QUALIFYING');
        return { fixture, referralId, paymentId };
    }

    it('voids REFUNDED a referral whose refund inside the hold lost its void, even after the hold', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifying();
        fixture.clock.advance({ ms: DAY_MS });
        const refundId = await executedRefund(paymentId, 1000, fixture.clock.now());
        await applyExecutedRefund(
            { refundId },
            { clock: fixture.clock, referralVoid: failingVoid }
        );
        expect((await referralRow(referralId)).status).toBe('QUALIFYING');
        fixture.clock.advance({ ms: HOLD_DAYS * DAY_MS });

        // Act
        const summary = await sweepReferrals({}, enginePorts({ clock: fixture.clock }));

        // Assert: judged at the refund's time, not the sweep's; never QUALIFIED.
        expect(summary.voidedByRepair).toBe(1);
        expect(await referralRow(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'REFUNDED',
            voidedAt: fixture.clock.now()
        });
    });

    it('voids CHARGEBACK a referral whose chargeback lost its void', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifying();
        await createChargebackDetection({
            markPayments: createPaymentReconciliationMarkPayments(fixture.clock),
            clock: fixture.clock,
            referralVoid: failingVoid
        }).detect({
            payment: {
                id: paymentId,
                subscriptionId: fixture.started.subscriptionId,
                status: 'SUCCEEDED'
            },
            actor: 'job',
            correlationId: crypto.randomUUID()
        });
        expect((await referralRow(referralId)).status).toBe('QUALIFYING');

        // Act
        await sweepReferrals({}, enginePorts({ clock: fixture.clock }));

        // Assert
        expect(await referralRow(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'CHARGEBACK'
        });
    });

    it('a refund executed after the hold does not void; the referral qualifies', async () => {
        const { fixture, referralId, paymentId } = await qualifying();
        fixture.clock.advance({ ms: HOLD_DAYS * DAY_MS });
        await executedRefund(paymentId, 1000, fixture.clock.now());
        await sweepReferrals({}, enginePorts({ clock: fixture.clock }));
        expect((await referralRow(referralId)).status).toBe('QUALIFIED');
    });
});
