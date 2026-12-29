import {
    coveredPeriods,
    emailOutbox,
    eq,
    manualPayments,
    payments,
    referrals,
    sql,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { qualifyReferralOnCredit } from '../../../src/services/billing/referral/referral-qualification.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { paymentFixture } from './support/payment-fixtures.js';
import {
    credit,
    earlierSubscription,
    pendingPayment,
    readReferral,
    referRefereeOf,
    setReferralProgram
} from './support/referral-fixtures.js';

afterEach(retireAgreements);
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
                charge: { source: 'PAYMENT', id: paymentId },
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
                charge: { source: 'PAYMENT', id: paymentId },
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

type Agreement = Pick<Awaited<ReturnType<typeof seedAgreement>>, 'payerId' | 'userId'>;

/** A `SIGNED_UP` referral of an existing user. */
const referUser = (userId: string) =>
    referRefereeOf({ user: { id: userId } } as Parameters<typeof referRefereeOf>[0]);

/** Writes one paid period of an agreement payer, by its own payment method. */
async function paidAgreementPeriod(agreement: Agreement, method: 'CARD' | 'MANUAL') {
    const db = getServiceTestDb();
    const at = new Date('2026-11-01T12:00:00.000Z');
    const period = { subscriptionId: agreement.payerId, periodStart: at, creditedAt: at };
    if (method === 'MANUAL') {
        const [manual] = await db
            .insert(manualPayments)
            .values({
                subscriptionId: agreement.payerId,
                periodStart: at,
                status: 'REGISTERED',
                registeredBy: agreement.userId,
                registeredAt: at
            })
            .returning({ id: manualPayments.id });
        await db.insert(coveredPeriods).values({ ...period, manualPaymentId: manual?.id });
        return;
    }
    const [payment] = await db
        .insert(payments)
        .values({
            subscriptionId: agreement.payerId,
            amount: 1500,
            currency: 'ARS',
            status: 'SUCCEEDED',
            provider: 'MERCADO_PAGO',
            providerFactId: `earlier-agreement-${crypto.randomUUID()}`,
            factAt: at
        })
        .returning({ id: payments.id });
    await db.insert(coveredPeriods).values({ ...period, paymentId: payment?.id });
}

async function onlyPaymentOf(subscriptionId: string) {
    const rows = await getServiceTestDb()
        .select()
        .from(payments)
        .where(eq(payments.subscriptionId, subscriptionId));
    expect(rows).toHaveLength(1);
    return rows[0];
}

describe('HOS-3429 the first card charge of an agreement', () => {
    it('AC-13.1 qualifies the referral with the payment and mails the referrer once', async () => {
        // Arrange: the mail names the hold of the program.
        await setReferralProgram({ holdDays: 30 });
        const f = await linkedAgreement();
        const referralId = await referUser(f.userId);
        const { ports } = recordingPorts(f);

        // Act
        await creditedCharge(f, ports);
        const qualified = await readReferral(referralId);
        f.clock.advance({ ms: 31 * 86_400_000 });
        await creditedCharge(f, ports);

        // Assert
        expect(qualified).toMatchObject({ status: 'QUALIFYING', voidedReason: null });
        const rows = await getServiceTestDb()
            .select({ id: payments.id })
            .from(payments)
            .where(eq(payments.subscriptionId, f.payerId))
            .orderBy(payments.factAt);
        expect(rows).toHaveLength(2);
        expect(qualified.firstChargePaymentId).toBe(rows[0]?.id);
        expect(await readReferral(referralId)).toEqual(qualified);
        const mails = await getServiceTestDb()
            .select({ payload: emailOutbox.payload })
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, qualified.referrerUserId));
        expect(mails).toHaveLength(1);
        expect(JSON.stringify(mails[0])).toContain('FIRST_PAYMENT');
    });

    it('AC-13.7 a payer who paid another subscription by card is a prior subscriber', async () => {
        // Arrange
        const fixture = await paymentFixture();
        await credit(fixture, await pendingPayment(fixture));
        const f = await linkedAgreement({ userId: fixture.user.id });
        const referralId = await referRefereeOf(fixture);

        // Act
        await creditedCharge(f, recordingPorts(f).ports);

        // Assert
        expect(await readReferral(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'PRIOR_SUBSCRIBER',
            firstChargePaymentId: (await onlyPaymentOf(f.payerId))?.id
        });
    });

    it.each([
        'CARD',
        'MANUAL'
    ] as const)('AC-13.7 a payer who paid a previous agreement by %s is a prior subscriber', async (method) => {
        // Arrange
        const previous = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, state: 'CANCELLED', paymentMethod: method })
        );
        await paidAgreementPeriod(previous, method);
        const f = await linkedAgreement({ userId: previous.userId });
        const referralId = await referUser(f.userId);

        // Act
        await creditedCharge(f, recordingPorts(f).ports);

        // Assert
        expect(await readReferral(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedReason: 'PRIOR_SUBSCRIBER'
        });
    });

    it('a previous agreement never paid does not make the payer a prior subscriber', async () => {
        const previous = await linkedAgreement({ state: 'CHARGE_DECLINED' });
        const f = await linkedAgreement({ userId: previous.userId });
        const referralId = await referUser(f.userId);
        await creditedCharge(f, recordingPorts(f).ports);
        expect(await readReferral(referralId)).toMatchObject({ status: 'QUALIFYING' });
    });

    it('AC-13.6 a failing referral step never blocks the credit of an agreement', async () => {
        // Arrange
        const f = await linkedAgreement();
        const referralId = await referUser(f.userId);
        const [payment] = await getServiceTestDb()
            .insert(payments)
            .values({
                subscriptionId: f.payerId,
                amount: 1500,
                currency: 'ARS',
                status: 'PENDING',
                provider: 'MERCADO_PAGO',
                providerFactId: `agreement-referral-${crypto.randomUUID()}`,
                factAt: f.clock.now()
            })
            .returning({ id: payments.id });
        let called = 0;

        // Act
        const result = await creditPayment(
            { paymentId: payment?.id ?? '', chargeCreatedAt: f.clock.now() },
            {
                clock: f.clock,
                referralQualification: {
                    qualifyOnCredit: async () => {
                        called += 1;
                        throw new Error('referral step down');
                    }
                }
            }
        );

        // Assert
        expect(called).toBe(1);
        expect(result.outcome).toBe('CREDITED');
        expect((await onlyPaymentOf(f.payerId))?.status).toBe('SUCCEEDED');
        expect(await readReferral(referralId)).toMatchObject({ status: 'SIGNED_UP' });
    });
});
