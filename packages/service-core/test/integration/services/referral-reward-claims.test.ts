import {
    courtesyGrants,
    eq,
    isNotNull,
    referralRewards,
    SYSTEM_USER_ID,
    subscriptionPauses
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    applyPendingReferralReward,
    type ReferralRewardPorts
} from '../../../src/services/billing/referral/referral-reward-application.js';
import { REFERRAL_CLAIM_STALE_MS } from '../../../src/services/billing/referral/referral-reward-claim.js';
import { grantTemporaryCourtesy } from '../../../src/services/billing/subscription/grant-temporary-courtesy.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    courtesyNow,
    retireCourtesyFixtures,
    seedCourtesyPrincipal
} from './support/courtesy-fixtures.js';
import { setReferralProgram } from './support/referral-fixtures.js';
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
const stale = new Date(courtesyNow.getTime() - REFERRAL_CLAIM_STALE_MS);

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

async function claimed(referralId: string, marker: string, at: Date) {
    await db
        .update(referralRewards)
        .set({ lastRefusalReason: marker, lastAttemptAt: at })
        .where(eq(referralRewards.referralId, referralId));
}

/** A courtesy granted by somebody else (not this referral) on the subscription. */
async function otherCourtesy(referrer: CourtesyReferrer, months = 1) {
    const granted = await grantTemporaryCourtesy(
        {
            subscriptionId: referrer.subscriptionId,
            months,
            grantedBy: SYSTEM_USER_ID,
            reason: 'support goodwill'
        },
        referrer.ports
    );
    if (!('courtesyGrantId' in granted))
        throw new Error(`courtesy not granted: ${granted.outcome}`);
    return granted.courtesyGrantId;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A grantCourtesy port that waits first, so both concurrent reservations run before any grant. */
function slowGrant(): ReferralRewardPorts['grantCourtesy'] {
    return async (input, ports) => {
        await sleep(300);
        return grantTemporaryCourtesy(input, ports);
    };
}

describe('HOS-3060 in-flight claims (reserve → call → confirm)', () => {
    it('a fresh claim of another sweep is left alone', async () => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        await claimed(
            referralId,
            `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`,
            courtesyNow
        );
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
        await claimed(referralId, `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`, stale);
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

    it('H2 S9: no grant of ours and no open pause → retried on the same subscription', async () => {
        // Arrange: the dead sweep never reached the commit.
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        await claimed(referralId, `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`, stale);

        // Act
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );

        // Assert
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
        expect(pauses(referrer)).toBe(1);
    });

    it('H2 S9: an open pause without our grant is ambiguous → STUCK_IN_FLIGHT, nothing called', async () => {
        // Arrange: the subscription is now under a courtesy that is not ours (the
        // call may have extended it).
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        const otherGrantId = await otherCourtesy(referrer);
        const marker = `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`;
        await claimed(referralId, marker, stale);
        const pausesBefore = pauses(referrer);

        // Act
        const clock = engineClock();
        const first = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock, referrer })
        );
        clock.advance({ ms: 60 * 60 * 1000 });
        const second = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock, referrer })
        );

        // Assert
        expect(first).toEqual({ outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' });
        expect(second).toEqual({ outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            lastRefusalReason: `STUCK_IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`,
            lastAttemptAt: clock.now()
        });
        expect(pauses(referrer)).toBe(pausesBefore);
        const [grant] = await grantsOf(referrer.subscriptionId);
        expect(grant).toMatchObject({ id: otherGrantId, months: 1 });
    });

    it('H2 S34: even with the live grant months unchanged → STUCK_IN_FLIGHT, never extended (security review)', async () => {
        // Arrange: the S34 extension carries no key of ours, so unchanged months
        // cannot prove a slow call will not still land.
        const referrer = await seedCourtesyPrincipal();
        const grantId = await otherCourtesy(referrer);
        const { referralId } = await pendingReward(referrer.userId);
        await claimed(
            referralId,
            `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:${grantId}:1:n`,
            stale
        );

        // Act
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );

        // Assert
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' });
        const [grant] = await grantsOf(referrer.subscriptionId);
        expect(grant).toMatchObject({ id: grantId, months: 1 });
        expect((await rewardOf(referralId))?.lastRefusalReason).toBe(
            `STUCK_IN_FLIGHT:COURTESY:${referrer.subscriptionId}:${grantId}:1:n`
        );
    });

    it('H2 S34: the live grant months moved → STUCK_IN_FLIGHT, never extended again', async () => {
        // Arrange: the snapshot says 1 month; the grant now has 2 (maybe ours).
        const referrer = await seedCourtesyPrincipal();
        const grantId = await otherCourtesy(referrer);
        await otherCourtesy(referrer);
        const { referralId } = await pendingReward(referrer.userId);
        await claimed(
            referralId,
            `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:${grantId}:1:n`,
            stale
        );

        // Act
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );

        // Assert
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' });
        const [grant] = await grantsOf(referrer.subscriptionId);
        expect(grant).toMatchObject({ id: grantId, months: 2 });
    });

    it('a malformed in-flight claim is stuck, never re-picked', async () => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        await claimed(referralId, `IN_FLIGHT:COURTESY:${referrer.subscriptionId}`, stale);
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );
        expect(result).toEqual({ outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' });
        expect(pauses(referrer)).toBe(0);
    });
});

describe('HOS-3060 a failed call keeps its claim (review M2)', () => {
    it.each([
        { failsAfterCommit: false, label: 'before the commit' },
        { failsAfterCommit: true, label: 'after the commit' }
    ])('a call that throws $label is resumed on the same target and grants once', async ({
        failsAfterCommit
    }) => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const { referralId } = await pendingReward(referrer.userId);
        let calls = 0;
        const ports = enginePorts({
            clock: engineClock(),
            referrer,
            grantCourtesy: async (input, courtesyPorts) => {
                calls += 1;
                if (calls === 1 && !failsAfterCommit) throw new Error('connection reset');
                const result = await grantTemporaryCourtesy(input, courtesyPorts);
                if (calls === 1) throw new Error('connection reset after commit');
                return result;
            }
        });

        // Act 1: the call throws.
        const failed = await applyPendingReferralReward({ referralId }, ports);
        const afterFailure = await rewardOf(referralId);
        const immediate = await applyPendingReferralReward({ referralId }, ports);
        // Act 2: once the claim is stale, the next run resumes it.
        await db
            .update(referralRewards)
            .set({ lastAttemptAt: stale })
            .where(eq(referralRewards.referralId, referralId));
        const resumed = await applyPendingReferralReward({ referralId }, ports);

        // Assert
        expect(failed).toEqual({ outcome: 'SKIPPED', reason: 'CALL_FAILED' });
        expect(afterFailure?.status).toBe('PENDING_APPLICATION');
        expect(afterFailure?.lastRefusalReason).toMatch(
            new RegExp(`^IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:`)
        );
        expect(immediate).toEqual({ outcome: 'SKIPPED', reason: 'CLAIMED_ELSEWHERE' });
        expect(resumed).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'COURTESY_MONTH' });
    });
});

describe('HOS-3060 concurrent attempts exercise the claim (review M5)', () => {
    it('S9: two concurrent attempts pause once and grant once', async () => {
        const referrer = await seedCourtesyPrincipal();
        const ports = enginePorts({ clock: engineClock(), referrer, grantCourtesy: slowGrant() });
        const { referralId } = await pendingReward(referrer.userId);
        const results = await Promise.all([
            applyPendingReferralReward({ referralId }, ports),
            applyPendingReferralReward({ referralId }, ports)
        ]);
        expect(results.filter((result) => result.outcome === 'APPLIED')).toHaveLength(1);
        expect(results).toContainEqual({ outcome: 'SKIPPED', reason: 'CLAIMED_ELSEWHERE' });
        expect(pauses(referrer)).toBe(1);
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(1);
    });

    it('S34: two concurrent attempts extend the live courtesy by exactly one month', async () => {
        // Arrange: the referrer is already under a live courtesy (EXTENDED path).
        const referrer = await seedCourtesyPrincipal();
        const grantId = await otherCourtesy(referrer);
        const ports = enginePorts({ clock: engineClock(), referrer, grantCourtesy: slowGrant() });
        const { referralId } = await pendingReward(referrer.userId);

        // Act
        const results = await Promise.all([
            applyPendingReferralReward({ referralId }, ports),
            applyPendingReferralReward({ referralId }, ports)
        ]);

        // Assert
        expect(results.filter((result) => result.outcome === 'APPLIED')).toHaveLength(1);
        const [grant] = await grantsOf(referrer.subscriptionId);
        expect(grant).toMatchObject({ id: grantId, months: 2 });
        const [pause] = await db
            .select({ expectedEndAt: subscriptionPauses.expectedEndAt })
            .from(subscriptionPauses)
            .where(eq(subscriptionPauses.subscriptionId, referrer.subscriptionId));
        expect(pause?.expectedEndAt).toEqual(grant?.endsAt);
    });
});

describe('HOS-3060 stale TRIAL claims resume the trial (security review)', () => {
    it('a stale trial claim is retried (the redemption key makes it idempotent)', async () => {
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const { referralId } = await pendingReward(trial.userId);
        await claimed(referralId, 'IN_FLIGHT:TRIAL:accommodation:n', stale);
        const result = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock, simulator: trial.simulator })
        );
        expect(result).toEqual({ outcome: 'APPLIED', kind: 'TRIAL_EXTENSION' });
    });

    it.each([
        { extensionApplied: true },
        { extensionApplied: false }
    ])('extension applied before the crash: $extensionApplied → trial once, no courtesy', async ({
        extensionApplied
    }) => {
        // Arrange: the referrer started paying after the claim was written.
        const clock = engineClock();
        const trial = await trialReferrer(clock);
        const { referralId } = await pendingReward(trial.userId);
        if (extensionApplied)
            await trial.simulator.extendTrial({
                userId: trial.userId,
                vertical: VerticalEnum.ACCOMMODATION,
                days: 30,
                redemptionKey: `referral:${referralId}`
            });
        await claimed(referralId, 'IN_FLIGHT:TRIAL:accommodation:n', stale);
        const paying = await seedCourtesyPrincipal({ userId: trial.userId });
        const ports = enginePorts({ clock, referrer: paying, simulator: trial.simulator });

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
