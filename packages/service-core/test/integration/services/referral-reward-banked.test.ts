import {
    billingOptions,
    courtesyGrants,
    eq,
    isNotNull,
    permanentGrantVerticals,
    providerLinks,
    referralRewards,
    SYSTEM_USER_ID,
    subscriptionPauses,
    subscriptions,
    users
} from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { voidReferralReward } from '../../../src/services/billing/referral/referral-admin.service.js';
import {
    applyPendingReferralReward,
    REFERRAL_CLAIM_STALE_MS,
    type ReferralRewardPorts
} from '../../../src/services/billing/referral/referral-reward-application.js';
import { grantTemporaryCourtesy } from '../../../src/services/billing/subscription/grant-temporary-courtesy.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    courtesyNow,
    createPermanentAnchor,
    retireCourtesyFixtures,
    seedCourtesyPrincipal
} from './support/courtesy-fixtures.js';
import { seedGrantPlan } from './support/permanent-grant-fixtures.js';
import { insertUser, setReferralProgram } from './support/referral-fixtures.js';
import {
    type CourtesyReferrer,
    engineClock,
    enginePorts,
    ensureSystemUser,
    pendingReward,
    retireOpenReferrals,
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
    await db
        .update(referralRewards)
        .set({ courtesyGrantId: null })
        .where(isNotNull(referralRewards.courtesyGrantId));
    await retireCourtesyFixtures();
});
afterAll(closeServiceTestPool);

const pauses = (referrer: CourtesyReferrer) =>
    referrer.harness.calls.filter((call) => call.startsWith('pause:')).length;

async function grantsOf(subscriptionId: string) {
    return db
        .select()
        .from(courtesyGrants)
        .where(eq(courtesyGrants.subscriptionId, subscriptionId));
}

async function bankedBy(referrer: CourtesyReferrer, ports?: ReferralRewardPorts) {
    const { referralId } = await pendingReward(referrer.userId);
    const result = await applyPendingReferralReward(
        { referralId },
        ports ?? enginePorts({ clock: engineClock(), referrer })
    );
    return { referralId, result, reward: await rewardOf(referralId) };
}

describe('HOS-3060 every courtesy refusal banks the month (D1, AC-13)', () => {
    it('annual plan → COURTESY_REFUSED:NOT_MONTHLY, banked mail once', async () => {
        const referrer = await seedCourtesyPrincipal({ annual: true });
        const { referralId, result, reward } = await bankedBy(referrer);
        expect(result).toEqual({ outcome: 'BANKED', reason: 'COURTESY_REFUSED:NOT_MONTHLY' });
        expect(reward).toMatchObject({
            status: 'PENDING_APPLICATION',
            kind: 'BANKED_MONTH',
            lastRefusalReason: 'COURTESY_REFUSED:NOT_MONTHLY',
            lastAttemptAt: courtesyNow
        });
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ referralId, rewardKind: 'BANKED_MONTH' });
    });

    it('customer pause → COURTESY_REFUSED:SUBSCRIPTION_PAUSED', async () => {
        const referrer = await seedCourtesyPrincipal();
        await db
            .update(subscriptions)
            .set({ status: 'PAUSED' })
            .where(eq(subscriptions.id, referrer.subscriptionId));
        await db.insert(subscriptionPauses).values({
            subscriptionId: referrer.subscriptionId,
            reason: 'CUSTOMER_REQUEST',
            requestedMonths: 1,
            startsAt: courtesyNow,
            expectedEndAt: new Date('2026-11-14T12:00:00.000Z')
        });
        const { result } = await bankedBy(referrer);
        expect(result).toEqual({
            outcome: 'BANKED',
            reason: 'COURTESY_REFUSED:SUBSCRIPTION_PAUSED'
        });
    });

    it('a PRINCIPAL in grace → COURTESY_REFUSED:NOT_ELIGIBLE', async () => {
        const referrer = await seedCourtesyPrincipal();
        await db
            .update(subscriptions)
            .set({ status: 'GRACE_PERIOD' })
            .where(eq(subscriptions.id, referrer.subscriptionId));
        expect((await bankedBy(referrer)).result).toEqual({
            outcome: 'BANKED',
            reason: 'COURTESY_REFUSED:NOT_ELIGIBLE'
        });
    });

    it('a live permanent grant → COURTESY_REFUSED:LIVE_GRANT_ANCHOR', async () => {
        const anchor = await createPermanentAnchor();
        const referrer = await seedCourtesyPrincipal({ userId: anchor.userId });
        expect((await bankedBy(referrer)).result).toEqual({
            outcome: 'BANKED',
            reason: 'COURTESY_REFUSED:LIVE_GRANT_ANCHOR'
        });
        expect(pauses(referrer)).toBe(0);
    });

    it('a card subscription without provider link → COURTESY_REFUSED:NO_PROVIDER_LINK', async () => {
        const referrer = await seedCourtesyPrincipal();
        await db
            .delete(providerLinks)
            .where(eq(providerLinks.subscriptionId, referrer.subscriptionId));
        expect((await bankedBy(referrer)).result).toEqual({
            outcome: 'BANKED',
            reason: 'COURTESY_REFUSED:NO_PROVIDER_LINK'
        });
    });

    it('the provider does not apply the pause → COURTESY_NOT_APPLIED', async () => {
        const referrer = await seedCourtesyPrincipal({ pauseAcknowledgesOnly: true });
        expect((await bankedBy(referrer)).result).toEqual({
            outcome: 'BANKED',
            reason: 'COURTESY_NOT_APPLIED'
        });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(0);
    });

    it('a race during the provider pause → COURTESY_LOST_RACE', async () => {
        const anchor = await createPermanentAnchor({ vertical: 'venue' });
        const plan = await seedGrantPlan(db, 'accommodation');
        const referrer = await seedCourtesyPrincipal({
            userId: anchor.userId,
            onPause: async () => {
                await db.insert(permanentGrantVerticals).values({
                    permanentGrantId: anchor.grantId,
                    vertical: 'accommodation',
                    ...plan
                });
            }
        });
        expect((await bankedBy(referrer)).result).toEqual({
            outcome: 'BANKED',
            reason: 'COURTESY_LOST_RACE'
        });
    });

    it('no subscription and no trial → NO_SUBSCRIPTION, no provider call', async () => {
        const referrerUserId = await insertUser('bare-referrer');
        const { referralId } = await pendingReward(referrerUserId);
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock() })
        );
        expect(result).toEqual({ outcome: 'BANKED', reason: 'NO_SUBSCRIPTION' });
        expect(await rewardMails(referrerUserId)).toHaveLength(1);
    });

    it('a banned referrer → REFERRER_INACTIVE, no provider call, no mail', async () => {
        const referrer = await seedCourtesyPrincipal();
        await db.update(users).set({ banned: true }).where(eq(users.id, referrer.userId));
        expect((await bankedBy(referrer)).result).toEqual({
            outcome: 'BANKED',
            reason: 'REFERRER_INACTIVE'
        });
        expect(pauses(referrer)).toBe(0);
        expect(await rewardMails(referrer.userId)).toHaveLength(0);
    });
});

describe('HOS-3060 retry of a banked month (D1, AC-13, AC-15)', () => {
    it('applies the banked month once the plan becomes monthly, without a second mail', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal({ annual: true });
        const clock = engineClock();
        const ports = enginePorts({ clock, referrer });
        const { referralId } = await pendingReward(referrer.userId);
        await applyPendingReferralReward({ referralId }, ports);
        const [sub] = await db
            .select({ optionId: subscriptions.billingOptionId })
            .from(subscriptions)
            .where(eq(subscriptions.id, referrer.subscriptionId));
        await db
            .update(billingOptions)
            .set({ cycle: 'monthly' })
            .where(eq(billingOptions.id, sub?.optionId as string));

        // Act
        const retried = await applyPendingReferralReward({ referralId }, ports);

        // Assert
        expect(retried).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        const reward = await rewardOf(referralId);
        expect(reward).toMatchObject({ status: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect((await grantsOf(referrer.subscriptionId))[0]?.id).toBe(reward?.courtesyGrantId);
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'BANKED_MONTH' });
    });

    it('retries LOST_RACE on the next run and applies it', async () => {
        // Arrange: the first courtesy call loses a race, the second one runs for real.
        const referrer = await seedCourtesyPrincipal();
        let calls = 0;
        const ports = enginePorts({
            clock: engineClock(),
            referrer,
            grantCourtesy: async (input, courtesyPorts) => {
                calls += 1;
                if (calls === 1) return { outcome: 'LOST_RACE' };
                return grantTemporaryCourtesy(input, courtesyPorts);
            }
        });
        const { referralId } = await pendingReward(referrer.userId);

        // Act
        const first = await applyPendingReferralReward({ referralId }, ports);
        const second = await applyPendingReferralReward({ referralId }, ports);

        // Assert
        expect(first).toEqual({ outcome: 'BANKED', reason: 'COURTESY_LOST_RACE' });
        expect(second).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
    });

    it('two concurrent retries call the provider once', async () => {
        const referrer = await seedCourtesyPrincipal();
        const ports = enginePorts({ clock: engineClock(), referrer });
        const { referralId } = await pendingReward(referrer.userId);
        const results = await Promise.all([
            applyPendingReferralReward({ referralId }, ports),
            applyPendingReferralReward({ referralId }, ports)
        ]);
        expect(results.filter((result) => result.outcome === 'APPLIED')).toHaveLength(1);
        expect(pauses(referrer)).toBe(1);
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
    });
});

describe('HOS-3060 admin void vs. retry (HOS-3059 contract)', () => {
    async function admin() {
        const id = await insertUser('referral-admin');
        return { id, roles: [], permissions: [PermissionEnum.BILLING_MANAGE_REFERRALS] };
    }

    it('a void landing during the provider call wins: the reward stays VOIDED', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const actor = await admin();
        const clock = engineClock();
        const { referralId, rewardId } = await pendingReward(referrer.userId);
        const ports = enginePorts({
            clock,
            referrer,
            grantCourtesy: async (input, courtesyPorts) => {
                // No referral lock is held during the call, so the admin is not blocked.
                await voidReferralReward({ actor, rewardId }, { clock });
                return grantTemporaryCourtesy(input, courtesyPorts);
            }
        });

        // Act
        const result = await applyPendingReferralReward({ referralId }, ports);

        // Assert
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'SUPERSEDED' });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'VOIDED',
            voidedBy: actor.id,
            appliedAt: null,
            courtesyGrantId: null
        });
        expect(await rewardMails(referrer.userId)).toHaveLength(0);
    });

    it('a void before the retry leaves nothing to apply and calls no provider', async () => {
        const referrer = await seedCourtesyPrincipal();
        const clock = engineClock();
        const { referralId, rewardId } = await pendingReward(referrer.userId);
        await voidReferralReward({ actor: await admin(), rewardId }, { clock });
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock, referrer })
        );
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'NOT_PENDING' });
        expect(pauses(referrer)).toBe(0);
    });
});

describe('HOS-3060 in-flight claims (reserve → call → confirm)', () => {
    async function claimed(referralId: string, marker: string, at: Date) {
        await db
            .update(referralRewards)
            .set({ lastRefusalReason: marker, lastAttemptAt: at })
            .where(eq(referralRewards.referralId, referralId));
    }

    it('a fresh claim of another sweep is left alone', async () => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        await claimed(referralId, `IN_FLIGHT:COURTESY:${referrer.subscriptionId}`, courtesyNow);
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'CLAIMED_ELSEWHERE' });
        expect(pauses(referrer)).toBe(0);
    });

    it('a stale courtesy claim whose grant exists is confirmed from it, without a new pause', async () => {
        // Arrange: the dead sweep's courtesy committed, its confirmation did not.
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        const granted = await grantTemporaryCourtesy(
            {
                subscriptionId: referrer.subscriptionId,
                months: 1,
                grantedBy: SYSTEM_USER_ID,
                reason: `referral:${referralId}`
            },
            referrer.ports
        );
        const stale = new Date(courtesyNow.getTime() - REFERRAL_CLAIM_STALE_MS);
        await claimed(referralId, `IN_FLIGHT:COURTESY:${referrer.subscriptionId}`, stale);
        const pausesBefore = pauses(referrer);

        // Act
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );

        // Assert
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            courtesyGrantId: 'courtesyGrantId' in granted ? granted.courtesyGrantId : 'missing'
        });
        expect(pauses(referrer)).toBe(pausesBefore);
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
    });

    it('a stale courtesy claim with no grant of this referral is never retried blindly', async () => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        const marker = `IN_FLIGHT:COURTESY:${referrer.subscriptionId}`;
        const stale = new Date(courtesyNow.getTime() - REFERRAL_CLAIM_STALE_MS);
        await claimed(referralId, marker, stale);
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            lastRefusalReason: marker
        });
        expect(pauses(referrer)).toBe(0);
    });

    it('a stale trial claim is retried (the redemption key makes it idempotent)', async () => {
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const { referralId } = await pendingReward(trial.userId);
        const stale = new Date(courtesyNow.getTime() - REFERRAL_CLAIM_STALE_MS);
        await claimed(referralId, 'IN_FLIGHT:TRIAL:accommodation', stale);
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock, simulator: trial.simulator })
        );
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'TRIAL_EXTENSION' });
    });

    describe('a stale TRIAL claim resumes the trial even if the referrer started paying', () => {
        async function staleTrialNowPaying(input: { readonly extensionApplied: boolean }) {
            const clock = engineClock();
            const trial = await trialReferrer(clock);
            const { referralId } = await pendingReward(trial.userId);
            if (input.extensionApplied)
                await trial.simulator.extendTrial({
                    userId: trial.userId,
                    vertical: VerticalEnum.ACCOMMODATION,
                    days: 30,
                    redemptionKey: `referral:${referralId}`
                });
            const stale = new Date(courtesyNow.getTime() - REFERRAL_CLAIM_STALE_MS);
            await claimed(referralId, 'IN_FLIGHT:TRIAL:accommodation', stale);
            const paying = await seedCourtesyPrincipal({ userId: trial.userId });
            const ports = enginePorts({ clock, referrer: paying, simulator: trial.simulator });
            return { trial, referralId, paying, ports };
        }

        it.each([
            { extensionApplied: true },
            { extensionApplied: false }
        ])('extension applied before the crash: $extensionApplied → trial once, no courtesy', async ({
            extensionApplied
        }) => {
            // Arrange
            const { trial, referralId, paying, ports } = await staleTrialNowPaying({
                extensionApplied
            });

            // Act
            const first = await applyPendingReferralReward({ referralId }, ports);
            const second = await applyPendingReferralReward({ referralId }, ports);

            // Assert
            expect(first).toEqual({ outcome: 'APPLIED', kind: 'TRIAL_EXTENSION' });
            expect(second).toEqual({ outcome: 'SKIPPED', reason: 'NOT_PENDING' });
            expect(await rewardOf(referralId)).toMatchObject({
                kind: 'TRIAL_EXTENSION',
                courtesyGrantId: null,
                trialId: trial.trialId
            });
            expect(await grantsOf(paying.subscriptionId)).toHaveLength(0);
            expect(pauses(paying)).toBe(0);
            expect(
                trial.simulator.trialEndsAt({
                    userId: trial.userId,
                    vertical: VerticalEnum.ACCOMMODATION
                })
            ).toEqual(new Date(trial.endsAt.getTime() + 30 * 86_400_000));
        });
    });
});
