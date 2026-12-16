import {
    courtesyGrants,
    eq,
    isNotNull,
    referralRewards,
    referrals,
    SYSTEM_USER_ID
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enqueueReferralProgressMail } from '../../../src/services/billing/referral/referral-progress-mail.js';
import { applyPendingReferralReward } from '../../../src/services/billing/referral/referral-reward-application.js';
import { REFERRAL_CLAIM_STALE_MS } from '../../../src/services/billing/referral/referral-reward-claim.js';
import {
    markStuckReferralRewardApplied,
    retryStuckReferralReward
} from '../../../src/services/billing/referral/referral-stuck-resolution.service.js';
import { grantTemporaryCourtesy } from '../../../src/services/billing/subscription/grant-temporary-courtesy.service.js';
import type { Actor } from '../../../src/types/index.js';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers.js';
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
    progressMails,
    retireOpenReferrals,
    rewardMails,
    rewardOf,
    trialReferrer
} from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();
const clock = { now: () => new Date(courtesyNow) };
const stale = new Date(courtesyNow.getTime() - REFERRAL_CLAIM_STALE_MS);
const admin: Actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_MANAGE_REFERRALS]
};
const actions = [
    ['mark applied', markStuckReferralRewardApplied],
    ['retry', retryStuckReferralReward]
] as const;

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await ensureSystemUser();
    await retireOpenReferrals();
});
afterEach(async () => {
    await db
        .update(referralRewards)
        .set({ courtesyGrantId: null, trialId: null })
        .where(isNotNull(referralRewards.referralId));
    await retireCourtesyFixtures();
});
afterAll(closeServiceTestPool);

async function setMarker(referralId: string, marker: string | null, at: Date | null) {
    await db
        .update(referralRewards)
        .set({ lastRefusalReason: marker, lastAttemptAt: at })
        .where(eq(referralRewards.referralId, referralId));
}

/** A reward of the referrer stuck on a courtesy claim of its subscription. */
async function stuckCourtesy(referrer: CourtesyReferrer, grant: string | null = null, months = 0) {
    const ids = await pendingReward(referrer.userId);
    const marker = `STUCK_IN_FLIGHT:COURTESY:${referrer.subscriptionId}:${grant ?? 'none'}:${months}:n`;
    await setMarker(ids.referralId, marker, stale);
    return { ...ids, marker };
}

async function courtesy(referrer: CourtesyReferrer, reason: string) {
    const granted = await grantTemporaryCourtesy(
        { subscriptionId: referrer.subscriptionId, months: 1, grantedBy: SYSTEM_USER_ID, reason },
        referrer.ports
    );
    if (!('courtesyGrantId' in granted)) throw new Error(`courtesy: ${granted.outcome}`);
    return { id: granted.courtesyGrantId, endsAt: granted.endsAt };
}

describe('HOS-3105 stuck reward actions: refusals', () => {
    it.each(
        actions
    )('%s refuses an actor without the permission before any lookup', async (_n, act) => {
        const noPermission: Actor = { id: admin.id, roles: [], permissions: [] };
        await expect(
            act({ actor: noPermission, rewardId: crypto.randomUUID() }, { clock })
        ).rejects.toMatchObject({ reason: 'REFERRAL_ADMIN_FORBIDDEN' });
        await expect(act({ rewardId: crypto.randomUUID() }, { clock })).rejects.toMatchObject({
            reason: 'REFERRAL_ADMIN_FORBIDDEN'
        });
    });

    it.each(
        actions
    )('%s answers an unknown reward with REFERRAL_REWARD_NOT_FOUND', async (_n, act) => {
        await expect(
            act({ actor: admin, rewardId: crypto.randomUUID() }, { clock })
        ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_NOT_FOUND', code: 'NOT_FOUND' });
    });

    it.each(
        actions
    )('%s answers a fresh in-flight claim with REFERRAL_REWARD_IN_FLIGHT', async (_n, act) => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await pendingReward(referrer.userId);
        const marker = `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`;
        await setMarker(referralId, marker, courtesyNow);
        await expect(act({ actor: admin, rewardId }, { clock })).rejects.toMatchObject({
            reason: 'REFERRAL_REWARD_IN_FLIGHT'
        });
        expect((await rewardOf(referralId))?.lastRefusalReason).toBe(marker);
    });

    it.each(
        actions
    )('%s answers a reward that is not stuck with REFERRAL_REWARD_NOT_STUCK', async (_n, act) => {
        const referrer = await seedCourtesyPrincipal();
        const cases: readonly [string | null, Date | null][] = [
            [null, null],
            ['COURTESY_LOST_RACE', stale],
            // A stale claim is the sweep's to settle, not the operator's.
            [`IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:n`, stale]
        ];
        for (const [marker, at] of cases) {
            const { referralId, rewardId } = await pendingReward(referrer.userId);
            await setMarker(referralId, marker, at);
            await expect(act({ actor: admin, rewardId }, { clock })).rejects.toMatchObject({
                reason: 'REFERRAL_REWARD_NOT_STUCK'
            });
        }
        const applied = await pendingReward(referrer.userId);
        await db
            .update(referralRewards)
            .set({
                status: 'APPLIED',
                appliedAt: courtesyNow,
                lastRefusalReason: 'STUCK_IN_FLIGHT:x'
            })
            .where(eq(referralRewards.id, applied.rewardId));
        await expect(
            act({ actor: admin, rewardId: applied.rewardId }, { clock })
        ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_NOT_STUCK' });
    });

    it.each(actions)('%s refuses an unreadable stuck claim', async (_n, act) => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await pendingReward(referrer.userId);
        await setMarker(referralId, 'STUCK_IN_FLIGHT:garbage', stale);
        await expect(act({ actor: admin, rewardId }, { clock })).rejects.toMatchObject({
            reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE'
        });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            lastRefusalReason: 'STUCK_IN_FLIGHT:garbage'
        });
    });
});

describe('HOS-3105 mark applied', () => {
    it('applies an S34 claim on the extended grant, sends the mail once and refuses a second time', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const other = await courtesy(referrer, 'support goodwill');
        const { referralId, rewardId } = await stuckCourtesy(referrer, other.id, 1);

        // Act
        const result = await markStuckReferralRewardApplied({ actor: admin, rewardId }, { clock });

        // Assert
        expect(result).toEqual({
            rewardId,
            referralId,
            status: 'APPLIED',
            kind: 'COURTESY_MONTH',
            resolvedAt: courtesyNow,
            resolvedBy: admin.id,
            previousClaim: `STUCK_IN_FLIGHT:COURTESY:${referrer.subscriptionId}:${other.id}:1:n`,
            courtesyGrantId: other.id
        });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            kind: 'COURTESY_MONTH',
            appliedAt: courtesyNow,
            courtesyGrantId: other.id,
            lastRefusalReason: null
        });
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ referralId, rewardKind: 'COURTESY_MONTH' });
        expect((mails[0]?.payload as { resumeOn?: string }).resumeOn).toBeTypeOf('string');
        await expect(
            markStuckReferralRewardApplied({ actor: admin, rewardId }, { clock })
        ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_NOT_STUCK' });
        expect(await rewardMails(referrer.userId)).toHaveLength(1);
    });

    it('links the grant of this referral when the S9 committed', async () => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await stuckCourtesy(referrer);
        const own = await courtesy(referrer, `referral:${referralId}`);
        const result = await markStuckReferralRewardApplied({ actor: admin, rewardId }, { clock });
        expect(result.courtesyGrantId).toBe(own.id);
        expect((await rewardOf(referralId))?.courtesyGrantId).toBe(own.id);
    });

    it('applies with no grant link when no grant row exists, and mails the applied month after the banked one', async () => {
        // Arrange: the month was banked first, so the referrer already got the MONTH_BANKED
        // progress mail (HOS-3103); the reward mail is still unsent.
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await stuckCourtesy(referrer);
        const [referral] = await db.select().from(referrals).where(eq(referrals.id, referralId));
        if (!referral) throw new Error('referral missing');
        await enqueueReferralProgressMail({
            tx: db,
            referralId,
            referrerUserId: referral.referrerUserId,
            refereeUserId: referral.refereeUserId,
            kind: 'MONTH_BANKED',
            banked: { reason: 'COURTESY_REFUSED:NOT_MONTHLY', months: 1 }
        });

        // Act
        const result = await markStuckReferralRewardApplied({ actor: admin, rewardId }, { clock });

        // Assert
        expect(result.courtesyGrantId).toBeNull();
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            courtesyGrantId: null
        });
        expect(await progressMails(referrer.userId, 'MONTH_BANKED')).toHaveLength(1);
        const mails = await rewardMails(referrer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'COURTESY_MONTH' });
        expect(mails[0]?.payload).not.toHaveProperty('resumeOn');
    });

    it('applies a trial claim as a trial extension linked to the trial', async () => {
        const trial = await trialReferrer(engineClock());
        const { referralId, rewardId } = await pendingReward(trial.userId);
        await setMarker(referralId, 'STUCK_IN_FLIGHT:TRIAL:accommodation:n', stale);
        const result = await markStuckReferralRewardApplied({ actor: admin, rewardId }, { clock });
        expect(result.kind).toBe('TRIAL_EXTENSION');
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'APPLIED',
            kind: 'TRIAL_EXTENSION',
            trialId: trial.trialId
        });
        const mails = await rewardMails(trial.userId);
        expect(mails[0]?.payload).toMatchObject({ rewardKind: 'TRIAL_EXTENSION', trialDays: 30 });
    });
});

describe('HOS-3105 retry', () => {
    it('clears a provably empty S9 claim and the next sweep applies it once', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await stuckCourtesy(referrer);

        // Act
        const result = await retryStuckReferralReward({ actor: admin, rewardId }, { clock });
        const reward = await rewardOf(referralId);
        const swept = await applyPendingReferralReward(
            { referralId },
            enginePorts({ clock: engineClock(), referrer })
        );

        // Assert
        expect(result).toMatchObject({ status: 'PENDING_APPLICATION', courtesyGrantId: null });
        expect(reward).toMatchObject({
            status: 'PENDING_APPLICATION',
            lastRefusalReason: null,
            lastAttemptAt: null
        });
        expect(swept).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        const grants = await db
            .select()
            .from(courtesyGrants)
            .where(eq(courtesyGrants.subscriptionId, referrer.subscriptionId));
        expect(grants).toHaveLength(1);
    });

    it('refuses when the effect is unknown and leaves the reward untouched', async () => {
        const referrer = await seedCourtesyPrincipal();
        const other = await courtesy(referrer, 'support goodwill');
        // S34 claim, S9 claim under an open pause of somebody else, and our own grant.
        const s34 = await stuckCourtesy(referrer, other.id, 1);
        const s9 = await stuckCourtesy(referrer);
        for (const { referralId, rewardId, marker } of [s34, s9]) {
            await expect(
                retryStuckReferralReward({ actor: admin, rewardId }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_RETRY_UNSAFE' });
            expect(await rewardOf(referralId)).toMatchObject({
                status: 'PENDING_APPLICATION',
                lastRefusalReason: marker,
                lastAttemptAt: stale
            });
        }
    });

    it('refuses when the S9 grant of this referral exists (use mark applied)', async () => {
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await stuckCourtesy(referrer);
        await courtesy(referrer, `referral:${referralId}`);
        await expect(
            retryStuckReferralReward({ actor: admin, rewardId }, { clock })
        ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_RETRY_UNSAFE' });
    });

    it('refuses a trial claim', async () => {
        const trial = await trialReferrer(engineClock());
        const { referralId, rewardId } = await pendingReward(trial.userId);
        await setMarker(referralId, 'STUCK_IN_FLIGHT:TRIAL:accommodation:n', stale);
        await expect(
            retryStuckReferralReward({ actor: admin, rewardId }, { clock })
        ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_RETRY_UNSAFE' });
    });
});

/** Waits until some backend is blocked on a row lock of this database. */
async function waitForLockWaiter(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
        const { rows } = await getServiceTestPool().query<{ waiting: number }>(
            `SELECT count(*)::int AS waiting FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'`
        );
        if ((rows[0]?.waiting ?? 0) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('The admin action never waited on the referral lock');
}

describe('HOS-3105 race with the sweep', () => {
    it.each(
        actions
    )('%s: a claim refreshed between the read and the update wins, and the action answers IN_FLIGHT', async (_n, act) => {
        // Arrange: a sweep holds the referral lock (its reservation transaction).
        const referrer = await seedCourtesyPrincipal();
        const { referralId, rewardId } = await stuckCourtesy(referrer);
        const fresh = `IN_FLIGHT:COURTESY:${referrer.subscriptionId}:none:0:sweep`;
        let pending: Promise<unknown> | undefined;

        // Act: the admin action starts, blocks on the lock, and the sweep
        // writes a fresh claim before releasing it.
        await db.transaction(async (tx) => {
            await tx
                .select()
                .from(referrals)
                .where(eq(referrals.id, referralId))
                .for('no key update');
            pending = act({ actor: admin, rewardId }, { clock }).then(
                () => 'resolved',
                (error: unknown) => error
            );
            await waitForLockWaiter();
            await tx
                .update(referralRewards)
                .set({ lastRefusalReason: fresh, lastAttemptAt: courtesyNow })
                .where(eq(referralRewards.id, rewardId));
        });

        // Assert
        expect(await pending).toMatchObject({ reason: 'REFERRAL_REWARD_IN_FLIGHT' });
        expect(await rewardOf(referralId)).toMatchObject({
            status: 'PENDING_APPLICATION',
            lastRefusalReason: fresh,
            lastAttemptAt: courtesyNow
        });
        expect(await rewardMails(referrer.userId)).toHaveLength(0);
    });
});
