import {
    and,
    type DrizzleClient,
    emailOutbox,
    emailOutboxModel,
    eq,
    payments,
    referralRewards,
    referrals,
    sql,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import {
    attributeReferral,
    getOrCreateReferralCode
} from '../../../src/services/billing/referral/referral-attribution.service.js';
import { enqueueReferralProgressMailIsolated } from '../../../src/services/billing/referral/referral-progress-mail.js';
import { REFERRAL_PROGRESS_TEMPLATE } from '../../../src/services/billing/referral/referral-progress-notice.js';
import { qualifyReferralOnCredit } from '../../../src/services/billing/referral/referral-qualification.service.js';
import {
    createReferralReward,
    repairReferralQualification
} from '../../../src/services/billing/referral/referral-reward-engine.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    courtesyNow,
    retireCourtesyFixtures,
    seedCourtesyPrincipal
} from './support/courtesy-fixtures.js';
import { paymentFixture } from './support/payment-fixtures.js';
import {
    credit,
    DAY_MS,
    earlierSubscription,
    pendingPayment,
    readReferral,
    referRefereeOf,
    setReferralProgram
} from './support/referral-fixtures.js';
import {
    ensureSystemUser,
    insertReferee,
    qualifiedReferral,
    referFixtureUser,
    retireOpenReferrals,
    rewardHistory
} from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await ensureSystemUser();
    await retireOpenReferrals();
});
afterEach(async () => {
    vi.restoreAllMocks();
    await db
        .update(referralRewards)
        .set({ courtesyGrantId: null })
        .where(sql`${referralRewards.courtesyGrantId} IS NOT NULL`);
    await retireCourtesyFixtures();
});
afterAll(closeServiceTestPool);

/** Every `referral.progress` row of the referrer. */
async function progressMails(referrerUserId: string) {
    return db
        .select({
            payload: emailOutbox.payload,
            dedupKey: emailOutbox.dedupKey,
            recipientEmail: emailOutbox.recipientEmail
        })
        .from(emailOutbox)
        .where(
            and(
                eq(emailOutbox.recipientUserId, referrerUserId),
                eq(emailOutbox.template, REFERRAL_PROGRESS_TEMPLATE)
            )
        );
}

/**
 * Makes every `referral.progress` enqueue fail with a real database error inside its
 * savepoint; the other mails of the same write (the payment receipt) go through.
 */
function failProgressEnqueue(): void {
    const original = emailOutboxModel.enqueue.bind(emailOutboxModel);
    vi.spyOn(emailOutboxModel, 'enqueue').mockImplementation(async (row, tx) => {
        if (row.template !== REFERRAL_PROGRESS_TEMPLATE) return original(row, tx);
        await (tx as DrizzleClient).execute(sql`SELECT 1 / 0`);
        throw new Error('unreachable');
    });
}

/** Gives the fixture's referee a first name that the mail must mask. */
async function nameReferee(userId: string): Promise<void> {
    await db.update(users).set({ firstName: 'María José Pérez' }).where(eq(users.id, userId));
}

describe('HOS-3103 FIRST_PAYMENT: the referee made their first payment and the hold started', () => {
    it('enqueues one mail with the masked name and the hold, whatever replays the credit or repairs it', async () => {
        // Arrange: a hold other than the seeded one, so the payload proves it read the program.
        await setReferralProgram({ holdDays: 21 });
        const fixture = await paymentFixture();
        await nameReferee(fixture.user.id);
        const referralId = await referRefereeOf(fixture);
        const { referrerUserId } = await readReferral(referralId);
        const paymentId = await pendingPayment(fixture);

        // Act
        await credit(fixture, paymentId);
        const afterCredit = await progressMails(referrerUserId);
        await credit(fixture, paymentId);
        await enqueueReferralProgressMailIsolated({
            referralId,
            referrerUserId,
            refereeUserId: fixture.user.id,
            kind: 'FIRST_PAYMENT'
        });
        const mails = await progressMails(referrerUserId);

        // Assert
        expect((await readReferral(referralId)).status).toBe('QUALIFYING');
        expect(afterCredit).toHaveLength(1);
        expect(mails).toEqual(afterCredit);
        expect(mails[0]?.payload).toEqual({
            referralId,
            locale: 'es',
            kind: 'FIRST_PAYMENT',
            refereeDisplayName: 'María',
            holdDays: 21
        });
        expect(JSON.stringify(mails[0]?.payload)).not.toContain(fixture.user.email);
    });

    it('sends nothing when the first charge voids the referral (PRIOR_SUBSCRIBER)', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const { referrerUserId } = await readReferral(referralId);
        await earlierSubscription(fixture, { paidBy: 'PROVIDER' });
        const paymentId = await pendingPayment(fixture);

        // Act
        await credit(fixture, paymentId);

        // Assert
        expect((await readReferral(referralId)).status).toBe('VOIDED');
        expect(await progressMails(referrerUserId)).toHaveLength(0);
    });

    it('is sent by the sweep repair of a lost qualification, once across two runs', async () => {
        // Arrange: the credit-time step is lost.
        const fixture = await paymentFixture();
        const referralId = await referFixtureUser({
            referrerUserId: await insertReferee('Ana'),
            refereeUserId: fixture.user.id
        });
        const { referrerUserId } = await readReferral(referralId);
        const paymentId = await pendingPayment(fixture);
        await creditPayment(
            { paymentId, chargeCreatedAt: fixture.clock.now() },
            {
                clock: fixture.clock,
                referralQualification: {
                    qualifyOnCredit: async () => {
                        throw new Error('lost step');
                    }
                }
            }
        );
        expect(await progressMails(referrerUserId)).toHaveLength(0);

        // Act
        const first = await repairReferralQualification({ referralId, now: fixture.clock.now() });
        const second = await repairReferralQualification({ referralId, now: fixture.clock.now() });

        // Assert
        expect([first, second]).toEqual(['QUALIFIED', 'NONE']);
        expect(await progressMails(referrerUserId)).toHaveLength(1);
    });

    it('a failing enqueue never fails the credit nor undoes the qualification', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const { referrerUserId } = await readReferral(referralId);
        const paymentId = await pendingPayment(fixture);
        failProgressEnqueue();

        // Act
        const result = await creditPayment(
            { paymentId, chargeCreatedAt: fixture.clock.now() },
            { clock: fixture.clock }
        );

        // Assert
        expect(result.outcome).toBe('CREDITED');
        const [payment] = await db
            .select({ status: payments.status })
            .from(payments)
            .where(eq(payments.id, paymentId));
        expect(payment?.status).toBe('SUCCEEDED');
        expect(await readReferral(referralId)).toMatchObject({
            status: 'QUALIFYING',
            firstChargePaymentId: paymentId
        });
        expect(await progressMails(referrerUserId)).toHaveLength(0);
    });

    it('a failing enqueue inside a direct qualification keeps the caller transaction usable', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const referralId = await referRefereeOf(fixture);
        const [subscription] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, fixture.started.subscriptionId));
        const paymentId = await pendingPayment(fixture);
        failProgressEnqueue();

        // Act
        const outcome = await db.transaction(async (tx) => {
            const result = await qualifyReferralOnCredit({
                tx,
                paymentId,
                subscription,
                isFirstCharge: true,
                creditedAt: fixture.clock.now()
            });
            await tx.execute(sql`SELECT 1`);
            return result;
        });

        // Assert
        expect(outcome.decision.action).toBe('QUALIFY');
        expect((await readReferral(referralId)).status).toBe('QUALIFYING');
    });
});

describe('HOS-3103 SIGNED_UP: the referee signed up through the referrer link', () => {
    it('enqueues one mail when the attribution is created, and none on a repeated signup', async () => {
        // Arrange
        const referrerUserId = await insertReferee('Ana');
        const refereeUserId = await insertReferee('Lucía Gómez');
        const { code } = await getOrCreateReferralCode({ userId: referrerUserId });

        // Act
        const first = await attributeReferral({ refereeUserId, code });
        const afterSignup = await progressMails(referrerUserId);
        const second = await attributeReferral({ refereeUserId, code });
        await enqueueReferralProgressMailIsolated({
            referralId: first.referralId ?? '',
            referrerUserId,
            refereeUserId,
            kind: 'SIGNED_UP'
        });
        const mails = await progressMails(referrerUserId);

        // Assert
        expect([first.outcome, second.outcome]).toEqual(['ATTRIBUTED', 'ALREADY_ATTRIBUTED']);
        expect(afterSignup).toHaveLength(1);
        expect(mails).toEqual(afterSignup);
        expect(mails[0]?.payload).toEqual({
            referralId: first.referralId,
            locale: 'es',
            kind: 'SIGNED_UP',
            refereeDisplayName: 'Lucía'
        });
    });

    it('a failing enqueue never fails the signup attribution', async () => {
        // Arrange
        const referrerUserId = await insertReferee('Ana');
        const refereeUserId = await insertReferee('Lucía');
        const { code } = await getOrCreateReferralCode({ userId: referrerUserId });
        failProgressEnqueue();

        // Act
        const result = await attributeReferral({ refereeUserId, code });

        // Assert
        expect(result.outcome).toBe('ATTRIBUTED');
        const [row] = await db
            .select({ status: referrals.status })
            .from(referrals)
            .where(eq(referrals.refereeUserId, refereeUserId));
        expect(row?.status).toBe('SIGNED_UP');
        expect(await progressMails(referrerUserId)).toHaveLength(0);
    });
});

describe('HOS-3103 CAP_REACHED: the referral was recorded OVER_CAP', () => {
    /** A paying referrer with six months already counted against the cap. */
    async function referrerAtCap() {
        const referrer = await seedCourtesyPrincipal();
        await rewardHistory(
            referrer.userId,
            Array.from({ length: 6 }, () => ({
                status: 'APPLIED',
                createdAt: new Date(courtesyNow.getTime() - 10 * DAY_MS)
            }))
        );
        return referrer;
    }

    it('enqueues one mail with the cap read from the program across two passes', async () => {
        // Arrange
        const referrer = await referrerAtCap();
        const referralId = await qualifiedReferral(referrer.userId);

        // Act
        const first = await createReferralReward({ referralId, now: courtesyNow });
        const afterPass = await progressMails(referrer.userId);
        const second = await createReferralReward({ referralId, now: courtesyNow });
        await enqueueReferralProgressMailIsolated({
            referralId,
            referrerUserId: referrer.userId,
            refereeUserId: (await readReferral(referralId)).refereeUserId,
            kind: 'CAP_REACHED'
        });
        const mails = await progressMails(referrer.userId);

        // Assert
        expect([first.outcome, second.outcome]).toEqual(['OVER_CAP', 'NONE']);
        expect(afterPass).toHaveLength(1);
        expect(mails).toEqual(afterPass);
        expect(mails[0]?.payload).toEqual({
            referralId,
            locale: 'es',
            kind: 'CAP_REACHED',
            refereeDisplayName: 'María',
            annualCapMonths: 6
        });
    });

    it('sends nothing for a reward created within the cap', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const referralId = await qualifiedReferral(referrer.userId);

        // Act
        const result = await createReferralReward({ referralId, now: courtesyNow });

        // Assert
        expect(result.outcome).toBe('CREATED');
        expect(await progressMails(referrer.userId)).toHaveLength(0);
    });

    it('a failing enqueue never undoes the OVER_CAP record', async () => {
        // Arrange
        const referrer = await referrerAtCap();
        const referralId = await qualifiedReferral(referrer.userId);
        failProgressEnqueue();

        // Act
        const result = await createReferralReward({ referralId, now: courtesyNow });

        // Assert
        expect(result.outcome).toBe('OVER_CAP');
        expect((await readReferral(referralId)).status).toBe('REWARDED');
        expect(await progressMails(referrer.userId)).toHaveLength(0);
    });
});
