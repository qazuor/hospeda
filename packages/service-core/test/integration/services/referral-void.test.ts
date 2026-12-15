import { eq, payments, reconciliationMarks, referrals, sql } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { applyExecutedRefund } from '../../../src/services/billing/payment/apply-executed-refund.service.js';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { createChargebackDetection } from '../../../src/services/billing/reconciliation/chargeback/chargeback-detection.js';
import type { ReferralPaymentVoid } from '../../../src/services/billing/referral/referral-void.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { paymentFixture } from './support/payment-fixtures.js';
import {
    credit,
    DAY_MS,
    executedRefund,
    type Fixture,
    pendingPayment,
    readReferral,
    referRefereeOf,
    setReferralProgram
} from './support/referral-fixtures.js';

afterAll(closeServiceTestPool);

const HOLD_DAYS = 30;

beforeEach(async () => {
    await setReferralProgram({ holdDays: HOLD_DAYS });
});

/** A void port whose step fails with a real database error inside its savepoint. */
const failingVoid: ReferralPaymentVoid = {
    voidForPayment: async ({ tx }) => {
        await tx.execute(sql`SELECT 1 / 0`);
        throw new Error('unreachable');
    }
};

async function qualifiedReferee() {
    const fixture = await paymentFixture();
    const referralId = await referRefereeOf(fixture);
    const paymentId = await pendingPayment(fixture);
    await credit(fixture, paymentId);
    expect((await readReferral(referralId)).status).toBe('QUALIFYING');
    return { fixture, referralId, paymentId };
}

function chargebackRead(fixture: Fixture, paymentId: string) {
    return {
        payment: {
            id: paymentId,
            subscriptionId: fixture.started.subscriptionId,
            status: 'SUCCEEDED'
        },
        actor: 'job' as const,
        correlationId: crypto.randomUUID()
    };
}

describe('HOS-3057 referral void on refund or chargeback of the first charge (AC-9)', () => {
    it('an executed partial refund before the hold voids it REFUNDED (spec D4, literal)', async () => {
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

    it('M2: one millisecond before first_charge_at + hold_days a refund still voids', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const refundId = await executedRefund(paymentId, 1000);
        fixture.clock.advance({ ms: HOLD_DAYS * DAY_MS - 1 });

        // Act
        await applyExecutedRefund({ refundId }, { clock: fixture.clock });

        // Assert
        expect(await readReferral(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'REFUNDED'
        });
    });

    it('M2: at first_charge_at + hold_days the hold is met by time, even while still QUALIFYING', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const before = await readReferral(referralId);
        const refundId = await executedRefund(paymentId, 1000);
        fixture.clock.advance({ ms: HOLD_DAYS * DAY_MS });

        // Act
        const applied = await applyExecutedRefund({ refundId }, { clock: fixture.clock });

        // Assert
        expect(applied.outcome).toBe('P4');
        expect(await readReferral(referralId)).toEqual(before);
    });

    it('M2: hold_days is read from referral_program, never hardcoded', async () => {
        // Arrange
        await setReferralProgram({ holdDays: 0 });
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const before = await readReferral(referralId);
        const refundId = await executedRefund(paymentId, 1000);

        // Act
        await applyExecutedRefund({ refundId }, { clock: fixture.clock });

        // Assert
        expect(await readReferral(referralId)).toEqual(before);
    });

    it('a refund of the SECOND charge does not void, and then the hold is met by that charge', async () => {
        // Arrange
        const { fixture, referralId, paymentId: first } = await qualifiedReferee();
        fixture.clock.advance({ ms: DAY_MS });
        const second = await pendingPayment(fixture);
        await credit(fixture, second);
        const before = await readReferral(referralId);

        // Act
        await applyExecutedRefund(
            { refundId: await executedRefund(second, 1000) },
            { clock: fixture.clock }
        );
        const afterSecondRefund = await readReferral(referralId);
        await applyExecutedRefund(
            { refundId: await executedRefund(first, 1000) },
            { clock: fixture.clock }
        );

        // Assert
        expect(afterSecondRefund).toEqual(before);
        expect(await readReferral(referralId)).toEqual(before);
    });

    it('a registered chargeback before the hold voids it CHARGEBACK, and a second read changes nothing', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const detection = createChargebackDetection({
            markPayments: createPaymentReconciliationMarkPayments(fixture.clock),
            clock: fixture.clock
        });

        // Act
        const first = await detection.detect(chargebackRead(fixture, paymentId));
        const afterFirst = await readReferral(referralId);
        fixture.clock.advance({ ms: 60_000 });
        const second = await detection.detect(chargebackRead(fixture, paymentId));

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

    it("a refund of a payment that qualified nobody leaves another referee's referral untouched", async () => {
        // Arrange
        const { referralId } = await qualifiedReferee();
        const before = await readReferral(referralId);
        const stranger = await paymentFixture();
        const paymentId = await pendingPayment(stranger);
        await credit(stranger, paymentId);
        const refundId = await executedRefund(paymentId, 1000);

        // Act
        const applied = await applyExecutedRefund({ refundId }, { clock: stranger.clock });

        // Assert
        expect(applied.outcome).toBe('P4');
        expect(await readReferral(referralId)).toEqual(before);
    });
});

describe('HOS-3057 review H1: a failing referral void never blocks the billing write', () => {
    it('the refund is still applied when the void fails', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const refundId = await executedRefund(paymentId, 1000);

        // Act
        const applied = await applyExecutedRefund(
            { refundId },
            { clock: fixture.clock, referralVoid: failingVoid }
        );

        // Assert
        expect(applied.outcome).toBe('P4');
        const [payment] = await getServiceTestDb()
            .select({ status: payments.status, refundedAmount: payments.refundedAmount })
            .from(payments)
            .where(eq(payments.id, paymentId));
        expect(payment).toEqual({ status: 'PARTIALLY_REFUNDED', refundedAmount: 1000 });
        expect((await readReferral(referralId)).status).toBe('QUALIFYING');
    });

    it('the CONTRACARGO mark is still registered when the void fails', async () => {
        // Arrange
        const { fixture, referralId, paymentId } = await qualifiedReferee();
        const detection = createChargebackDetection({
            markPayments: createPaymentReconciliationMarkPayments(fixture.clock),
            clock: fixture.clock,
            referralVoid: failingVoid
        });

        // Act
        const result = await detection.detect(chargebackRead(fixture, paymentId));

        // Assert
        expect(result.outcome).toBe('MARKED');
        if (!result.markId) throw new Error('mark id missing');
        const [mark] = await getServiceTestDb()
            .select({ reason: reconciliationMarks.reason })
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.id, result.markId));
        expect(mark?.reason).toBe('CONTRACARGO');
        expect((await readReferral(referralId)).status).toBe('QUALIFYING');
    });
});
