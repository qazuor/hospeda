import { VerticalsForBillingSimulator } from '@repo/billing-verticals-contract/testing';
import {
    courtesyGrants,
    eq,
    isNotNull,
    referralPrograms,
    referralRewards,
    referrals,
    SYSTEM_USER_ID,
    subscriptions,
    users
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    createReferralReward,
    sweepReferrals
} from '../../../src/services/billing/referral/referral-reward-engine.service.js';
import { enqueueReferralRewardMail } from '../../../src/services/billing/referral/referral-reward-mail.js';
import { seedAgreement } from './agreement-fixtures.js';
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
    insertUser,
    pendingPayment,
    setReferralProgram
} from './support/referral-fixtures.js';
import {
    engineClock,
    enginePorts,
    ensureSystemUser,
    insertReferee,
    progressMails,
    qualifiedReferral,
    referFixtureUser,
    referralRow,
    retireOpenReferrals,
    rewardHistory,
    rewardMails,
    rewardOf,
    trialReferrer
} from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await ensureSystemUser();
    await retireOpenReferrals();
});
afterEach(async () => {
    // Rewards reference the courtesy grants the courtesy fixtures delete.
    await db
        .update(referralRewards)
        .set({ courtesyGrantId: null })
        .where(isNotNull(referralRewards.courtesyGrantId));
    await retireCourtesyFixtures();
});
afterAll(closeServiceTestPool);

async function grantsOf(subscriptionId: string) {
    return db
        .select()
        .from(courtesyGrants)
        .where(eq(courtesyGrants.subscriptionId, subscriptionId));
}

async function statusOf(subscriptionId: string) {
    const [row] = await db
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId));
    return row?.status;
}

describe('HOS-3060 referral reward engine: hold → reward → courtesy (AC-11)', () => {
    it('waits for the hold, then grants one courtesy month, marks REWARDED and mails once', async () => {
        // Arrange: the referee's first charge, credited through P1, opens the hold.
        // hold_days 13 ends the hold before the fake provider's clock (courtesyNow),
        // so the provider's re-read is fresh for the act (`assertFreshForAct`).
        await setReferralProgram({ holdDays: 13 });
        const referrer = await seedCourtesyPrincipal();
        const referee = await paymentFixture();
        const referralId = await referFixtureUser({
            referrerUserId: referrer.userId,
            refereeUserId: referee.user.id
        });
        await credit(referee, await pendingPayment(referee));
        const firstChargeAt = (await referralRow(referralId)).firstChargeAt as Date;
        const clock = engineClock(new Date(firstChargeAt.getTime() + 13 * DAY_MS - 1));
        const ports = enginePorts({ clock, referrer });

        // Act 1: one millisecond before the hold.
        const early = await sweepReferrals({}, ports);

        // Assert 1
        expect(early.waiting).toBeGreaterThanOrEqual(1);
        expect((await referralRow(referralId)).status).toBe('QUALIFYING');
        expect(await rewardOf(referralId)).toBeNull();

        // Act 2: the hold elapsed with no refund or chargeback.
        clock.advance({ ms: 1 });
        await sweepReferrals({}, ports);

        // Assert 2
        const referral = await referralRow(referralId);
        expect(referral).toMatchObject({ status: 'REWARDED', qualifiedAt: clock.now() });
        const reward = await rewardOf(referralId);
        expect(reward).toMatchObject({
            kind: 'COURTESY_MONTH',
            status: 'APPLIED',
            months: 1,
            appliedAt: clock.now(),
            lastRefusalReason: null
        });
        const grants = await grantsOf(referrer.subscriptionId);
        expect(grants).toHaveLength(1);
        expect(grants[0]).toMatchObject({
            id: reward?.courtesyGrantId,
            months: 1,
            grantedBy: SYSTEM_USER_ID,
            reason: `referral:${referralId}`
        });
        expect(await statusOf(referrer.subscriptionId)).toBe('PAUSED');
        expect(referrer.harness.calls.filter((call) => call.startsWith('pause:'))).toHaveLength(1);
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({
            referralId,
            rewardKind: 'COURTESY_MONTH',
            months: 1,
            refereeDisplayName: 'María',
            resumeOn: grants[0] ? getLocalDateString({ instant: grants[0].endsAt }) : null
        });
        expect(JSON.stringify(mails[0]?.payload)).not.toContain('@');

        // Act 3: running the sweep again changes nothing (idempotent).
        await sweepReferrals({}, ports);

        // Assert 3
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
        expect(await rewardMails(referrer.userId)).toHaveLength(1);
        expect(referrer.harness.calls.filter((call) => call.startsWith('pause:'))).toHaveLength(1);
    });

    it('two concurrent sweeps grant exactly once and enqueue one mail', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const referralId = await qualifiedReferral(referrer.userId);
        const ports = enginePorts({ clock: engineClock(), referrer });

        // Act
        await Promise.all([sweepReferrals({}, ports), sweepReferrals({}, ports)]);

        // Assert
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
        expect(await rewardOf(referralId)).toMatchObject({ status: 'APPLIED' });
        expect(await rewardMails(referrer.userId)).toHaveLength(1);
        expect(referrer.harness.calls.filter((call) => call.startsWith('pause:'))).toHaveLength(1);
    });
});

describe('HOS-3060 annual cap (D4, AC-14)', () => {
    it('grants the sixth month: VOIDED, OVER_CAP and rewards older than 365 days do not count', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const inWindow = new Date(courtesyNow.getTime() - 10 * DAY_MS);
        await rewardHistory(referrer.userId, [
            ...Array.from({ length: 5 }, () => ({ status: 'APPLIED', createdAt: inWindow })),
            { status: 'VOIDED', createdAt: inWindow },
            { status: 'OVER_CAP', createdAt: inWindow },
            { status: 'OVER_CAP', createdAt: inWindow },
            { status: 'APPLIED', createdAt: new Date(courtesyNow.getTime() - 365 * DAY_MS) }
        ]);
        const referralId = await qualifiedReferral(referrer.userId);

        // Act
        await sweepReferrals({}, enginePorts({ clock: engineClock(), referrer }));

        // Assert
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            kind: 'COURTESY_MONTH'
        });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
    });

    it('records the seventh month OVER_CAP: nothing granted, no reward mail, referral REWARDED', async () => {
        // Arrange: six months already counted, the newest one second ago.
        const referrer = await seedCourtesyPrincipal();
        await rewardHistory(referrer.userId, [
            ...Array.from({ length: 5 }, () => ({
                status: 'APPLIED',
                createdAt: new Date(courtesyNow.getTime() - 364 * DAY_MS)
            })),
            { status: 'APPLIED', createdAt: new Date(courtesyNow.getTime() - 1000) }
        ]);
        const referralId = await qualifiedReferral(referrer.userId);
        const clock = engineClock();

        // Act
        const summary = await sweepReferrals({}, enginePorts({ clock, referrer }));

        // Assert
        expect(summary.overCap).toBe(1);
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'OVER_CAP',
            kind: 'BANKED_MONTH',
            courtesyGrantId: null,
            createdAt: clock.now()
        });
        expect(await referralRow(referralId)).toMatchObject({ status: 'REWARDED' });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(0);
        expect(await statusOf(referrer.subscriptionId)).toBe('ACTIVE');
        expect(await rewardMails(referrer.userId)).toHaveLength(0);
        // HOS-3103: the cap is announced by its progress mail.
        expect(await progressMails(referrer.userId, 'CAP_REACHED')).toHaveLength(1);
    });
});

describe('HOS-3060 eligibility re-check at reward time (D2)', () => {
    it('holds a referrer who is neither paying nor in trial, and rewards them once they start a trial', async () => {
        // Arrange
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const idle = await insertUser('idle-referrer');
        const referralId = await qualifiedReferral(idle);
        const ports = enginePorts({ clock, simulator: trial.simulator });

        // Act 1
        const summary = await sweepReferrals({}, ports);

        // Assert 1: nothing written, the cap is not consumed.
        expect(summary.ineligible).toBeGreaterThanOrEqual(1);
        expect(await referralRow(referralId)).toMatchObject({ status: 'QUALIFIED' });
        expect(await rewardOf(referralId)).toBeNull();

        // Act 2: the same referral now belongs to a referrer in trial.
        await db
            .update(referrals)
            .set({ referrerUserId: trial.userId })
            .where(eq(referrals.id, referralId));
        await sweepReferrals({}, ports);

        // Assert 2
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            kind: 'TRIAL_EXTENSION'
        });
    });

    it('holds a banned referrer even while paying', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        await db.update(users).set({ banned: true }).where(eq(users.id, referrer.userId));
        const referralId = await qualifiedReferral(referrer.userId);

        // Act
        await sweepReferrals({}, enginePorts({ clock: engineClock(), referrer }));

        // Assert
        expect(await referralRow(referralId)).toMatchObject({ status: 'QUALIFIED' });
        expect(await rewardOf(referralId)).toBeNull();
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(0);
    });

    it('holds a deleted referrer', async () => {
        const referrer = await seedCourtesyPrincipal();
        await db.update(users).set({ deletedAt: courtesyNow }).where(eq(users.id, referrer.userId));
        const referralId = await qualifiedReferral(referrer.userId);
        await sweepReferrals({}, enginePorts({ clock: engineClock(), referrer }));
        expect(await rewardOf(referralId)).toBeNull();
    });

    it('creates nothing while the program is disabled', async () => {
        const referrer = await seedCourtesyPrincipal();
        const referralId = await qualifiedReferral(referrer.userId);
        await db.update(referralPrograms).set({ enabled: false });
        try {
            const summary = await sweepReferrals(
                {},
                enginePorts({ clock: engineClock(), referrer })
            );
            expect(summary.programDisabled).toBeGreaterThanOrEqual(1);
            expect(await rewardOf(referralId)).toBeNull();
        } finally {
            await db.update(referralPrograms).set({ enabled: true });
        }
    });
});

describe('HOS-3434 an agreement-only referrer keeps the reward held and it is delivered once (AC-13.11)', () => {
    it('holds a QUALIFIED referral while the agreement is the only title, then rewards it once', async () => {
        const { userId } = await seedAgreement({
            tx: db,
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const referralId = await qualifiedReferral(userId);

        const held = await createReferralReward({ referralId, now: courtesyNow });
        expect(held).toEqual({ outcome: 'INELIGIBLE', reason: 'REFERRER_NOT_ELIGIBLE' });
        expect(await referralRow(referralId)).toMatchObject({ status: 'QUALIFIED' });
        expect(await rewardOf(referralId)).toBeNull();

        await seedCourtesyPrincipal({ userId });
        const created = await createReferralReward({ referralId, now: courtesyNow });
        expect(created.outcome).toBe('CREATED');
        expect(await referralRow(referralId)).toMatchObject({ status: 'REWARDED' });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            kind: 'BANKED_MONTH'
        });

        const again = await createReferralReward({ referralId, now: courtesyNow });
        expect(again).toEqual({ outcome: 'NONE' });
        expect(await rewardOf(referralId)).toMatchObject({ status: 'PENDING_APPLICATION' });
    });
});

describe('HOS-3060 trial referrer: +30 trial days (D2, AC-12)', () => {
    it('extends the trial by 30 days with the referral as redemption key, once', async () => {
        // Arrange
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const referralId = await qualifiedReferral(trial.userId);
        const ports = enginePorts({ clock, simulator: trial.simulator });

        // Act
        await sweepReferrals({}, ports);
        await sweepReferrals({}, ports);

        // Assert
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            kind: 'TRIAL_EXTENSION',
            trialId: trial.trialId,
            courtesyGrantId: null
        });
        expect(
            trial.simulator.trialEndsAt({
                userId: trial.userId,
                vertical: VerticalEnum.ACCOMMODATION
            })
        ).toEqual(new Date(trial.endsAt.getTime() + 30 * DAY_MS));
        const mails = await rewardMails(trial.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'TRIAL_EXTENSION', trialDays: 30 });
    });

    it('a rejected extension banks the month with the reason', async () => {
        // Arrange: only 10 days left under the ceiling.
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const simulator = new VerticalsForBillingSimulator({ clock });
        simulator.setTrial({
            userId: trial.userId,
            vertical: VerticalEnum.ACCOMMODATION,
            endsAt: trial.endsAt,
            remainingExtensionDays: 10
        });
        const referralId = await qualifiedReferral(trial.userId);

        // Act
        await sweepReferrals({}, enginePorts({ clock, simulator }));

        // Assert
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            kind: 'BANKED_MONTH',
            lastRefusalReason: 'TRIAL_REJECTED:CEILING_REACHED'
        });
        expect(await rewardMails(trial.userId)).toHaveLength(0);
        expect((await progressMails(trial.userId))[0]?.payload).toMatchObject({
            kind: 'MONTH_BANKED',
            bankReason: 'TRIAL_NOT_EXTENDABLE'
        });
    });
});

describe('HOS-3060 the courtesy mail dates the resume in Argentina (review L2)', () => {
    it('an end instant after midnight UTC is still the previous Argentine day', async () => {
        // Arrange: 02:00 UTC on the 15th is 23:00 on the 14th in Buenos Aires.
        const referrerUserId = await insertUser('mail-referrer');
        const refereeUserId = await insertReferee();

        // Act
        await getServiceTestDb().transaction(async (tx) => {
            await enqueueReferralRewardMail({
                tx,
                referralId: crypto.randomUUID(),
                referrerUserId,
                refereeUserId,
                rewardKind: 'COURTESY_MONTH',
                months: 1,
                resumeOn: new Date('2026-11-15T02:00:00.000Z')
            });
        });

        // Assert
        const [mail] = await rewardMails(referrerUserId);
        expect(mail?.payload).toMatchObject({ resumeOn: '2026-11-14' });
    });
});
