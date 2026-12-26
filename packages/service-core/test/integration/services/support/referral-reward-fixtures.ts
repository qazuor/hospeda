import type { Clock } from '@repo/billing-verticals-contract';
import { VerticalsForBillingSimulator } from '@repo/billing-verticals-contract/testing';
import {
    and,
    emailOutbox,
    eq,
    inArray,
    plans,
    planVersions,
    referralRewards,
    referrals,
    type SelectReferral,
    type SelectReferralReward,
    SYSTEM_USER_EMAIL,
    SYSTEM_USER_ID,
    trials,
    users
} from '@repo/db';
import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { type AdjustableClock, createAdjustableClock } from '@repo/test-clock';
import { REFERRAL_PROGRESS_TEMPLATE } from '../../../../src/services/billing/referral/referral-progress-notice.js';
import type { ReferralRewardPorts } from '../../../../src/services/billing/referral/referral-reward-application.js';
import { REFERRAL_REWARD_EARNED_TEMPLATE } from '../../../../src/services/billing/referral/referral-reward-earned-notice.js';
import { getServiceTestDb } from '../helpers.js';
import { courtesyNow, type seedCourtesyPrincipal } from './courtesy-fixtures.js';
import { nextPlanVersionRank } from './plan-version-rank.js';
import { DAY_MS, insertUser } from './referral-fixtures.js';

/** The courtesy principal of a referrer, with its fake-provider ports. */
export type CourtesyReferrer = Awaited<ReturnType<typeof seedCourtesyPrincipal>>;

/** Seeds the system user `grantedBy` names (it exists in every live environment). */
export async function ensureSystemUser(): Promise<void> {
    await getServiceTestDb()
        .insert(users)
        .values({
            id: SYSTEM_USER_ID,
            slug: 'system-user',
            email: SYSTEM_USER_EMAIL,
            displayName: 'System',
            emailVerified: true,
            lifecycleState: 'ACTIVE',
            isSystemAccount: true
        })
        .onConflictDoNothing();
}

/**
 * Voids every open referral and pending reward left by earlier tests in this
 * worker's database, so a sweep only meets the rows the current test seeded.
 */
export async function retireOpenReferrals(): Promise<void> {
    const db = getServiceTestDb();
    const at = new Date('2020-01-01T00:00:00.000Z');
    await db
        .update(referralRewards)
        .set({ status: 'VOIDED', voidedAt: at })
        .where(eq(referralRewards.status, 'PENDING_APPLICATION'));
    await db
        .update(referrals)
        .set({ status: 'VOIDED', voidedAt: at, voidedReason: 'ADMIN' })
        .where(inArray(referrals.status, ['SIGNED_UP', 'QUALIFYING', 'QUALIFIED']));
}

/** The engine's test clock, started where the courtesy fixtures live. */
export function engineClock(start: Date = courtesyNow): AdjustableClock {
    return createAdjustableClock({ start });
}

/** Ports with the referrer's fake provider (its lies on) and a verticals simulator. */
export function enginePorts(input: {
    readonly clock: Clock;
    readonly referrer?: CourtesyReferrer;
    readonly simulator?: VerticalsForBillingSimulator;
    readonly grantCourtesy?: ReferralRewardPorts['grantCourtesy'];
}): ReferralRewardPorts {
    const simulator = input.simulator ?? new VerticalsForBillingSimulator({ clock: input.clock });
    return {
        clock: input.clock,
        provider:
            input.referrer?.ports.provider ?? (null as unknown as ReferralRewardPorts['provider']),
        extendTrial: (args) => simulator.extendTrial(args),
        coverageNotices: { emitCoverageChanged: async () => undefined },
        ...(input.grantCourtesy ? { grantCourtesy: input.grantCourtesy } : {})
    };
}

/** Inserts a referee user with a first name (to check the masked name in the mail). */
export async function insertReferee(firstName: string | null = 'María José Pérez') {
    const id = await insertUser('referee');
    await getServiceTestDb().update(users).set({ firstName }).where(eq(users.id, id));
    return id;
}

/** A `QUALIFIED` referral of the referrer, ready for the reward pass. */
export async function qualifiedReferral(
    referrerUserId: string,
    qualifiedAt: Date = courtesyNow
): Promise<string> {
    const refereeUserId = await insertReferee();
    const [row] = await getServiceTestDb()
        .insert(referrals)
        .values({
            referrerUserId,
            refereeUserId,
            code: 'ABCD2345',
            status: 'QUALIFIED',
            qualifiedAt
        })
        .returning({ id: referrals.id });
    if (!row) throw new Error('referral missing');
    return row.id;
}

/** Past rewards of a referrer, each on its own `REWARDED` referral. */
export async function rewardHistory(
    referrerUserId: string,
    entries: readonly {
        readonly status: string;
        readonly createdAt: Date;
        readonly months?: number;
    }[]
): Promise<void> {
    for (const entry of entries) {
        const refereeUserId = await insertReferee();
        const [referral] = await getServiceTestDb()
            .insert(referrals)
            .values({
                referrerUserId,
                refereeUserId,
                code: 'ABCD2345',
                status: 'REWARDED',
                rewardedAt: entry.createdAt
            })
            .returning({ id: referrals.id });
        if (!referral) throw new Error('history referral missing');
        await getServiceTestDb()
            .insert(referralRewards)
            .values({
                referralId: referral.id,
                referrerUserId,
                kind: 'COURTESY_MONTH',
                status: entry.status,
                months: entry.months ?? 1,
                createdAt: entry.createdAt,
                voidedAt: entry.status === 'VOIDED' ? entry.createdAt : null
            });
    }
}

/** Gives a user a running trial in the accommodation vertical. */
export async function runningTrial(userId: string, endsAt: Date): Promise<string> {
    const db = getServiceTestDb();
    const [plan] = await db
        .insert(plans)
        .values({
            vertical: VerticalEnum.ACCOMMODATION,
            family: 'SINGLE',
            slug: `referral-trial-${crypto.randomUUID()}`,
            name: 'Trial'
        })
        .returning({ id: plans.id });
    if (!plan) throw new Error('trial plan missing');
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical: VerticalEnum.ACCOMMODATION,
            rank: nextPlanVersionRank(),
            sellable: true,
            current: true,
            trialDays: 14,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('trial version missing');
    const [trial] = await db
        .insert(trials)
        .values({
            userId,
            vertical: VerticalEnum.ACCOMMODATION,
            status: TrialStatusEnum.TRIAL_ACTIVE,
            trialPlanId: plan.id,
            floorEntitlementsVersionId: version.id,
            floorLimitsVersionId: version.id,
            floorTrialPlanVersionId: version.id,
            startedAt: new Date(endsAt.getTime() - 14 * DAY_MS),
            endsAt,
            emailPseudonym: crypto.randomUUID().replaceAll('-', '').repeat(2),
            deadlinesVersion: 1
        })
        .returning({ id: trials.id });
    if (!trial) throw new Error('trial missing');
    return trial.id;
}

/** Reads one referral. */
export async function referralRow(referralId: string): Promise<SelectReferral> {
    const [row] = await getServiceTestDb()
        .select()
        .from(referrals)
        .where(eq(referrals.id, referralId));
    if (!row) throw new Error('referral row missing');
    return row;
}

/** Reads the reward of a referral, or `null`. */
export async function rewardOf(referralId: string): Promise<SelectReferralReward | null> {
    const [row] = await getServiceTestDb()
        .select()
        .from(referralRewards)
        .where(eq(referralRewards.referralId, referralId));
    return row ?? null;
}

/** The reward mails of a referrer. */
export async function rewardMails(referrerUserId: string) {
    return getServiceTestDb()
        .select({ payload: emailOutbox.payload, dedupKey: emailOutbox.dedupKey })
        .from(emailOutbox)
        .where(
            and(
                eq(emailOutbox.recipientUserId, referrerUserId),
                eq(emailOutbox.template, REFERRAL_REWARD_EARNED_TEMPLATE)
            )
        );
}

/** Every `referral.progress` row (HOS-3103) of the referrer, optionally of one kind. */
export async function progressMails(referrerUserId: string, kind?: string) {
    const rows = await getServiceTestDb()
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
    return kind === undefined
        ? rows
        : rows.filter((row) => (row.payload as { kind?: string }).kind === kind);
}

/** A trial-only referrer (no subscription) with its trial programmed in the simulator. */
export async function trialReferrer(clock: Clock) {
    const userId = await insertUser('trial-referrer');
    const endsAt = new Date(clock.now().getTime() + 5 * DAY_MS);
    const trialId = await runningTrial(userId, endsAt);
    const simulator = new VerticalsForBillingSimulator({ clock });
    simulator.setTrial({
        userId,
        vertical: VerticalEnum.ACCOMMODATION,
        endsAt,
        remainingExtensionDays: 60
    });
    return { userId, trialId, endsAt, simulator };
}

/** A `SIGNED_UP` referral of a payment fixture's user (the referee) from the given referrer. */
export async function referFixtureUser(input: {
    readonly referrerUserId: string;
    readonly refereeUserId: string;
}): Promise<string> {
    await getServiceTestDb()
        .update(users)
        .set({ firstName: 'María José Pérez' })
        .where(eq(users.id, input.refereeUserId));
    const [row] = await getServiceTestDb()
        .insert(referrals)
        .values({
            ...input,
            code: 'ABCD2345',
            status: 'SIGNED_UP',
            // Before the fixture's charges: the referral existed when they were credited.
            createdAt: new Date('2026-01-01T00:00:00.000Z')
        })
        .returning({ id: referrals.id });
    if (!row) throw new Error('referral missing');
    return row.id;
}

/** A `REWARDED` referral whose reward is `PENDING_APPLICATION` (a banked month). */
export async function pendingReward(referrerUserId: string, at: Date = courtesyNow) {
    const refereeUserId = await insertReferee();
    const [referral] = await getServiceTestDb()
        .insert(referrals)
        .values({
            referrerUserId,
            refereeUserId,
            code: 'ABCD2345',
            status: 'REWARDED',
            rewardedAt: at
        })
        .returning({ id: referrals.id });
    if (!referral) throw new Error('pending referral missing');
    const [reward] = await getServiceTestDb()
        .insert(referralRewards)
        .values({
            referralId: referral.id,
            referrerUserId,
            kind: 'BANKED_MONTH',
            status: 'PENDING_APPLICATION',
            months: 1,
            createdAt: at
        })
        .returning({ id: referralRewards.id });
    if (!reward) throw new Error('pending reward missing');
    return { referralId: referral.id, rewardId: reward.id };
}
