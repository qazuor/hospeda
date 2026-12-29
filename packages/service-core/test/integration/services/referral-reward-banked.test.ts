import {
    billingOptions,
    courtesyGrants,
    eq,
    isNotNull,
    permanentGrantVerticals,
    providerLinks,
    referralEligibilityReader,
    referralRewards,
    subscriptionPauses,
    subscriptions,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAgreementOnlyReferrer } from '../../../src/services/billing/referral/agreement-only-referrer.js';
import { voidReferralReward } from '../../../src/services/billing/referral/referral-admin.service.js';
import {
    applyPendingReferralReward,
    type ReferralRewardPorts
} from '../../../src/services/billing/referral/referral-reward-application.js';
import { grantTemporaryCourtesy } from '../../../src/services/billing/subscription/grant-temporary-courtesy.service.js';
import { seedAgreement } from './agreement-fixtures.js';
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
    progressMails,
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
        // HOS-3103: a durable bank sends the MONTH_BANKED progress mail, not the reward mail.
        expect(await rewardMails(referrer.userId)).toHaveLength(0);
        const mails = await progressMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toEqual({
            referralId,
            locale: 'es',
            kind: 'MONTH_BANKED',
            refereeDisplayName: 'María',
            months: 1,
            bankReason: 'ANNUAL_PLAN'
        });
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
        expect(await rewardMails(referrerUserId)).toHaveLength(0);
        expect((await progressMails(referrerUserId)).map((mail) => mail.payload)).toMatchObject([
            { kind: 'MONTH_BANKED', bankReason: 'NO_SUBSCRIPTION' }
        ]);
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
        expect(await progressMails(referrer.userId)).toHaveLength(0);
    });
});

describe('HOS-3060 retry of a banked month (D1, AC-13, AC-15)', () => {
    it('applies the banked month once the plan becomes monthly: one banked mail, then one reward mail', async () => {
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
        // HOS-3103: the banked mail said why; the reward mail now says it was applied.
        expect(await progressMails(referrer.userId, 'MONTH_BANKED')).toHaveLength(1);
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'COURTESY_MONTH' });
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
        // A transient LOST_RACE sends no "banked" mail, so the one mail is the applied one.
        expect(await progressMails(referrer.userId)).toHaveLength(0);
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'COURTESY_MONTH' });
    });
});

describe('HOS-3060 admin void vs. retry (HOS-3059 contract)', () => {
    async function admin() {
        const id = await insertUser('referral-admin');
        return { id, roles: [], permissions: [PermissionEnum.BILLING_MANAGE_REFERRALS] };
    }

    it('a void during the provider call is refused while the claim is fresh (review M1)', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const actor = await admin();
        const clock = engineClock();
        const { referralId, rewardId } = await pendingReward(referrer.userId);
        let refusal: unknown = null;
        const ports = enginePorts({
            clock,
            referrer,
            grantCourtesy: async (input, courtesyPorts) => {
                // No referral lock is held during the call, so the admin is not blocked.
                refusal = await voidReferralReward({ actor, rewardId }, { clock }).catch(
                    (error: unknown) => error
                );
                return grantTemporaryCourtesy(input, courtesyPorts);
            }
        });

        // Act
        const result = await applyPendingReferralReward({ referralId }, ports);

        // Assert
        expect(refusal).toMatchObject({ reason: 'REFERRAL_REWARD_IN_FLIGHT' });
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await rewardOf(referralId)).toMatchObject({ status: 'APPLIED', voidedBy: null });
    });

    it('a void over a claim gone stale during the call wins: the reward stays VOIDED', async () => {
        // Arrange: the call outlives the stale age, so the admin may void.
        const referrer = await seedCourtesyPrincipal();
        const actor = await admin();
        const clock = engineClock();
        const { referralId, rewardId } = await pendingReward(referrer.userId);
        const ports = enginePorts({
            clock,
            referrer,
            grantCourtesy: async (input, courtesyPorts) => {
                await db
                    .update(referralRewards)
                    .set({ lastAttemptAt: new Date(courtesyNow.getTime() - 31 * 60 * 1000) })
                    .where(eq(referralRewards.id, rewardId));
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

describe('HOS-3060 target fallback (review M3)', () => {
    it('an annual PRINCIPAL never hides a monthly one in another vertical', async () => {
        // Arrange: the annual one is older, so it is the first candidate.
        const annual = await seedCourtesyPrincipal({ annual: true, vertical: 'venue' });
        const monthly = await seedCourtesyPrincipal({ userId: annual.userId });
        const { referralId } = await pendingReward(annual.userId);

        // Act
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer: monthly })
        );

        // Assert
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await grantsOf(monthly.subscriptionId)).toHaveLength(1);
        expect(await grantsOf(annual.subscriptionId)).toHaveLength(0);
    });

    it('a PRINCIPAL in grace never hides a running trial', async () => {
        // Arrange
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const grace = await seedCourtesyPrincipal({ userId: trial.userId });
        await db
            .update(subscriptions)
            .set({ status: 'GRACE_PERIOD' })
            .where(eq(subscriptions.id, grace.subscriptionId));
        const { referralId } = await pendingReward(trial.userId);

        // Act
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock, referrer: grace, simulator: trial.simulator })
        );

        // Assert
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'TRIAL_EXTENSION' });
        expect(pauses(grace)).toBe(0);
    });
});

describe('HOS-3434 agreement-only referrer keeps the month banked (AC-13.11)', () => {
    // Agreement terms are immutable (DB trigger) and keyed by a fresh user id,
    // so they are left to the worker's ephemeral database like every other fixture.

    it('banks the month without touching the child, then applies it once an ordinary subscription exists', async () => {
        const agreement = await seedAgreement({
            tx: db,
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Expected agreement child');
        const { referralId } = await pendingReward(agreement.userId);

        // Two passes: the month is retried on every run and the mail still goes out once.
        for (let run = 0; run < 2; run += 1) {
            const banked = await applyPendingReferralReward(
                { referralId },
                enginePorts({ clock: engineClock() })
            );
            expect(banked).toEqual({ outcome: 'BANKED', reason: 'AGREEMENT_ONLY' });
        }
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            kind: 'BANKED_MONTH',
            months: 1,
            lastRefusalReason: 'AGREEMENT_ONLY',
            lastAttemptAt: courtesyNow
        });
        expect((await progressMails(agreement.userId)).map((mail) => mail.payload)).toEqual([
            {
                referralId,
                locale: 'es',
                kind: 'MONTH_BANKED',
                refereeDisplayName: 'María',
                months: 1,
                bankReason: 'AGREEMENT_ONLY'
            }
        ]);
        expect(await grantsOf(childId)).toHaveLength(0);
        expect(await rewardMails(agreement.userId)).toHaveLength(0);

        const referrer = await seedCourtesyPrincipal({ userId: agreement.userId });
        const applied = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );
        expect(applied).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
        expect(await grantsOf(childId)).toHaveLength(0);
    });

    it('gives an annual subscription next to an agreement its own reason', async () => {
        const agreement = await seedAgreement({
            tx: db,
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const referrer = await seedCourtesyPrincipal({ userId: agreement.userId, annual: true });

        const { result } = await bankedBy(referrer);

        expect(result).toEqual({ outcome: 'BANKED', reason: 'COURTESY_REFUSED:NOT_MONTHLY' });
        expect((await progressMails(agreement.userId)).map((mail) => mail.payload)).toMatchObject([
            { kind: 'MONTH_BANKED', bankReason: 'ANNUAL_PLAN' }
        ]);
    });

    it('says the same as the page when the other subscription is paused by the customer', async () => {
        const agreement = await seedAgreement({
            tx: db,
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const referrer = await seedCourtesyPrincipal({ userId: agreement.userId });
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

        const facts = await referralEligibilityReader.readFacts({
            userId: agreement.userId,
            now: courtesyNow
        });
        const pause = await referralEligibilityReader.readCourtesyPauseFact({
            userId: agreement.userId
        });
        expect(isAgreementOnlyReferrer({ ...facts, ...pause })).toBe(true);
        expect(result).toEqual({ outcome: 'BANKED', reason: 'AGREEMENT_ONLY' });
        expect((await progressMails(agreement.userId)).map((mail) => mail.payload)).toMatchObject([
            { kind: 'MONTH_BANKED', bankReason: 'AGREEMENT_ONLY' }
        ]);
    });

    it('goes back to the usual reason once the agreement ended', async () => {
        const agreement = await seedAgreement({
            tx: db,
            lines: [{ vertical: 'venue' }],
            state: 'CANCELLED',
            paymentMethod: 'CARD'
        });
        const { referralId } = await pendingReward(agreement.userId);

        const banked = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock() })
        );

        expect(banked).toEqual({ outcome: 'BANKED', reason: 'NO_SUBSCRIPTION' });
        expect((await progressMails(agreement.userId)).map((mail) => mail.payload)).toMatchObject([
            { kind: 'MONTH_BANKED', bankReason: 'NO_SUBSCRIPTION' }
        ]);
    });
});
