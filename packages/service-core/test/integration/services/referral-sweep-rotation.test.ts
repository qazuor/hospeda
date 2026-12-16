import { eq, inArray, isNotNull, referralRewards, referrals } from '@repo/db';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { sweepReferrals } from '../../../src/services/billing/referral/referral-reward-engine.service.js';
import {
    listReferralWork,
    REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS
} from '../../../src/services/billing/referral/referral-sweep-work.js';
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
    type Fixture,
    insertUser,
    pendingPayment,
    setReferralProgram
} from './support/referral-fixtures.js';
import {
    engineClock,
    enginePorts,
    ensureSystemUser,
    pendingReward,
    qualifiedReferral,
    referFixtureUser,
    retireOpenReferrals,
    rewardOf
} from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await ensureSystemUser();
    await retireOpenReferrals();
    await db
        .update(referralRewards)
        .set({ status: 'VOIDED', voidedAt: courtesyNow })
        .where(eq(referralRewards.status, 'PENDING_APPLICATION'));
});
afterEach(async () => {
    await db
        .update(referralRewards)
        .set({ courtesyGrantId: null })
        .where(isNotNull(referralRewards.courtesyGrantId));
    await retireCourtesyFixtures();
});
afterAll(closeServiceTestPool);

const LIMIT = 3;

describe('HOS-3060 the sweep rotates its lists (review H1)', () => {
    it('more than `limit` never-resolving QUALIFIED rows do not starve a fresh one', async () => {
        // Arrange: four referrals of ineligible referrers, older than the fresh one.
        const clock = engineClock();
        const t = clock.now().getTime();
        const stuck: string[] = [];
        for (let index = 0; index < LIMIT + 1; index += 1) {
            const at = new Date(t - 10 * DAY_MS + index);
            const id = await qualifiedReferral(await insertUser('ineligible-referrer'), at);
            await db.update(referrals).set({ updatedAt: at }).where(eq(referrals.id, id));
            stuck.push(id);
        }
        const eligible = await seedCourtesyPrincipal();
        const freshAt = new Date(t - DAY_MS);
        const fresh = await qualifiedReferral(eligible.userId, freshAt);
        await db.update(referrals).set({ updatedAt: freshAt }).where(eq(referrals.id, fresh));
        const ports = enginePorts({ clock, referrer: eligible });

        // Act: two hourly runs.
        const first = await sweepReferrals({ limit: LIMIT }, ports);
        clock.advance({ ms: 60 * 60 * 1000 });
        const second = await sweepReferrals({ limit: LIMIT }, ports);

        // Assert
        expect(first.ineligible).toBe(LIMIT);
        expect(second.rewardsCreated).toBe(1);
        expect(await rewardOf(fresh)).not.toBeNull();
        const stamped = await db
            .select({ updatedAt: referrals.updatedAt })
            .from(referrals)
            .where(inArray(referrals.id, stuck));
        expect(stamped.every((row) => row.updatedAt.getTime() >= t)).toBe(true);
    });

    it('more than `limit` banked months do not starve a reward never attempted', async () => {
        // Arrange: four banked months attempted before, older than the fresh reward.
        const clock = engineClock();
        const t = clock.now().getTime();
        for (let index = 0; index < LIMIT + 1; index += 1) {
            const at = new Date(t - 10 * DAY_MS + index);
            const { rewardId } = await pendingReward(await insertUser('bare-referrer'), at);
            await db
                .update(referralRewards)
                .set({ lastAttemptAt: at, lastRefusalReason: 'NO_SUBSCRIPTION' })
                .where(eq(referralRewards.id, rewardId));
        }
        const fresh = await pendingReward(await insertUser('bare-referrer'), new Date(t - DAY_MS));

        // Act
        await sweepReferrals({ limit: LIMIT }, enginePorts({ clock }));
        clock.advance({ ms: 60 * 60 * 1000 });
        await sweepReferrals({ limit: LIMIT }, enginePorts({ clock }));

        // Assert
        expect((await rewardOf(fresh.referralId))?.lastAttemptAt).not.toBeNull();
    });

    it('stops starting new items once shouldStop answers true and reports it', async () => {
        const clock = engineClock();
        await pendingReward(await insertUser('bare-referrer'));
        const summary = await sweepReferrals(
            { limit: LIMIT, shouldStop: () => true },
            enginePorts({ clock })
        );
        expect(summary.stoppedEarly).toBe(true);
        expect(summary.banked).toBe(0);
    });
});

describe('HOS-3060 SIGNED_UP repair list (review H1, L1)', () => {
    /** Credits the fixture's next charge with the referral step lost. */
    async function creditLosingQualification(fixture: Fixture): Promise<Date> {
        const creditedAt = fixture.clock.now();
        await creditPayment(
            { paymentId: await pendingPayment(fixture), chargeCreatedAt: creditedAt },
            {
                clock: fixture.clock,
                referralQualification: {
                    qualifyOnCredit: async () => {
                        throw new Error('lost');
                    }
                }
            }
        );
        return creditedAt;
    }

    it('lists a referral whose first charge lost its step, within the repair window', async () => {
        const fixture = await paymentFixture();
        const referralId = await referFixtureUser({
            referrerUserId: await insertUser('referrer'),
            refereeUserId: fixture.user.id
        });
        const creditedAt = await creditLosingQualification(fixture);
        const inside = new Date(
            creditedAt.getTime() + (REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS - 1) * DAY_MS
        );
        const outside = new Date(
            creditedAt.getTime() + (REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS + 1) * DAY_MS
        );
        const listed = await listReferralWork({ tx: db, limit: 1000, now: inside });
        const late = await listReferralWork({ tx: db, limit: 1000, now: outside });
        expect(listed.signedUpWithCharge).toContain(referralId);
        expect(late.signedUpWithCharge).not.toContain(referralId);
    });

    it('does not list a referral whose earliest charge since it is not a first charge', async () => {
        // Arrange: the subscription was paid before the referral existed (P1 answers
        // NOT_FIRST_CHARGE for the renewal), so the repair would never act.
        const fixture = await paymentFixture();
        await credit(fixture, await pendingPayment(fixture));
        fixture.clock.advance({ ms: DAY_MS });
        const [row] = await db
            .insert(referrals)
            .values({
                referrerUserId: await insertUser('referrer'),
                refereeUserId: fixture.user.id,
                code: 'ABCD2345',
                status: 'SIGNED_UP',
                createdAt: fixture.clock.now()
            })
            .returning({ id: referrals.id });
        fixture.clock.advance({ ms: DAY_MS });
        await credit(fixture, await pendingPayment(fixture));

        // Act
        const work = await listReferralWork({ tx: db, limit: 1000, now: fixture.clock.now() });

        // Assert
        expect(
            (
                await db
                    .select()
                    .from(referrals)
                    .where(eq(referrals.id, row?.id ?? ''))
            )[0]?.status
        ).toBe('SIGNED_UP');
        expect(work.signedUpWithCharge).not.toContain(row?.id);
    });
});
