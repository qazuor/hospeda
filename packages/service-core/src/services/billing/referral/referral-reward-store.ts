/**
 * Row reads and writes of the referral reward engine (HOS-3060). Every function
 * takes the caller's transaction; the locking ORDER lives in the engine, these
 * helpers only take the lock they are named after.
 *
 * Lock contract (HOS-3059 review): `referral` first, then `referral_reward`,
 * both `FOR NO KEY UPDATE`, status re-read under the lock. The per-referrer cap
 * lock is an advisory transaction lock taken after the referral lock.
 *
 * @module referral-reward-store
 */
import type { DrizzleClient, SelectReferral, SelectReferralReward } from '@repo/db';
import {
    and,
    asc,
    courtesyGrants,
    coveredPeriods,
    eq,
    gt,
    gte,
    inArray,
    isNotNull,
    lt,
    ne,
    notInArray,
    payments,
    referralPrograms,
    referralRewards,
    referrals,
    refunds,
    SYSTEM_USER_ID,
    sql,
    subscriptions,
    trials,
    users
} from '@repo/db';
import { ServiceErrorCode, TrialStatusEnum } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { REFERRAL_CAP_WINDOW_DAYS } from './my-referrals.service';
import { isReferralOwnerActive } from './referral-attribution.service';

const DAY_MS = 86_400_000;

/** The singleton `referral_program` row (`ck_referral_program_single_row`). */
const REFERRAL_PROGRAM_ID = 1;

/** Reward statuses that never count toward the annual cap (HOS-3058 decision). */
const OUTSIDE_CAP_STATUSES = ['VOIDED', 'OVER_CAP'];

/**
 * PRINCIPAL statuses a courtesy month can be aimed at. `grantTemporaryCourtesy`
 * decides whether it really applies: anything it refuses banks the month.
 * `ACTIVE` first (S9), then `PAUSED` (S34 extension or a customer pause, which
 * the courtesy refuses), then the rest.
 */
const COURTESY_TARGET_STATUSES = ['ACTIVE', 'PAUSED', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'];

/** The program values the engine reads. */
export interface ReferralProgramValues {
    readonly rewardMonths: number;
    readonly holdDays: number;
    readonly annualCapMonths: number;
    readonly enabled: boolean;
}

/** Reads `referral_program`; a missing row is a deployment error, never a default. */
export async function readReferralProgram(input: {
    readonly tx: DrizzleClient;
}): Promise<ReferralProgramValues> {
    const [row] = await input.tx
        .select({
            rewardMonths: referralPrograms.rewardMonths,
            holdDays: referralPrograms.holdDays,
            annualCapMonths: referralPrograms.annualCapMonths,
            enabled: referralPrograms.enabled
        })
        .from(referralPrograms)
        .where(eq(referralPrograms.id, REFERRAL_PROGRAM_ID))
        .limit(1);
    if (!row)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Referral program row is missing',
            undefined,
            'REFERRAL_PROGRAM_MISSING'
        );
    return row;
}

/** Fails loudly when the system user `grantedBy` points at is missing (HOS-3061 note). */
export async function assertSystemUserExists(input: { readonly tx: DrizzleClient }): Promise<void> {
    const [row] = await input.tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, SYSTEM_USER_ID))
        .limit(1);
    if (!row)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'System user is missing; referral rewards cannot name their grantor',
            undefined,
            'SYSTEM_USER_MISSING'
        );
}

/** Locks one referral `FOR NO KEY UPDATE` and returns it as it is now. */
export async function lockReferralById(input: {
    readonly tx: DrizzleClient;
    readonly referralId: string;
}): Promise<SelectReferral | null> {
    const [row] = await input.tx
        .select()
        .from(referrals)
        .where(eq(referrals.id, input.referralId))
        .limit(1)
        .for('no key update');
    return row ?? null;
}

/** Locks the reward of a referral `FOR NO KEY UPDATE` (always after the referral). */
export async function lockRewardOfReferral(input: {
    readonly tx: DrizzleClient;
    readonly referralId: string;
}): Promise<SelectReferralReward | null> {
    const [row] = await input.tx
        .select()
        .from(referralRewards)
        .where(eq(referralRewards.referralId, input.referralId))
        .limit(1)
        .for('no key update');
    return row ?? null;
}

/** Serializes cap decisions of one referrer for the rest of the transaction. */
export async function lockReferrerCap(input: {
    readonly tx: DrizzleClient;
    readonly referrerUserId: string;
}): Promise<void> {
    await input.tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`referral-cap:${input.referrerUserId}`}, 0))`
    );
}

/** Months of the referrer's rewards created in the last 365 days, `VOIDED`/`OVER_CAP` excluded. */
export async function readMonthsInCapWindow(input: {
    readonly tx: DrizzleClient;
    readonly referrerUserId: string;
    readonly now: Date;
}): Promise<number> {
    const windowStart = new Date(input.now.getTime() - REFERRAL_CAP_WINDOW_DAYS * DAY_MS);
    const [row] = await input.tx
        .select({ months: sql<string | null>`sum(${referralRewards.months})` })
        .from(referralRewards)
        .where(
            and(
                eq(referralRewards.referrerUserId, input.referrerUserId),
                notInArray(referralRewards.status, OUTSIDE_CAP_STATUSES),
                gt(referralRewards.createdAt, windowStart)
            )
        );
    return Number(row?.months ?? 0);
}

/** Whether the user is neither soft-deleted nor under a live ban (same rule as attribution). */
export async function readUserActive(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly now: Date;
}): Promise<boolean> {
    const [owner] = await input.tx
        .select({ deletedAt: users.deletedAt, banned: users.banned, banExpires: users.banExpires })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
    return owner ? isReferralOwnerActive({ owner, now: input.now }) : false;
}

/** The referrer's PRINCIPAL a courtesy month would land on, or `null`. */
export async function findCourtesyTargetSubscription(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<string | null> {
    const [row] = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, COURTESY_TARGET_STATUSES)
            )
        )
        .orderBy(
            sql`CASE ${subscriptions.status} WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 ELSE 2 END`,
            asc(subscriptions.createdAt),
            asc(subscriptions.id)
        )
        .limit(1);
    return row?.id ?? null;
}

/** The referrer's running trial (the one ending first), or `null`. */
export async function findRunningTrial(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly now: Date;
}): Promise<{ readonly id: string; readonly vertical: string } | null> {
    const [row] = await input.tx
        .select({ id: trials.id, vertical: trials.vertical })
        .from(trials)
        .where(
            and(
                eq(trials.userId, input.userId),
                eq(trials.status, TrialStatusEnum.TRIAL_ACTIVE),
                gt(trials.endsAt, input.now)
            )
        )
        .orderBy(asc(trials.endsAt), asc(trials.id))
        .limit(1);
    return row ?? null;
}

/** The trial of a user in a vertical (the one `extendTrial` just moved). */
export async function findTrialId(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: string;
}): Promise<string | null> {
    const [row] = await input.tx
        .select({ id: trials.id })
        .from(trials)
        .where(and(eq(trials.userId, input.userId), eq(trials.vertical, input.vertical)))
        .limit(1);
    return row?.id ?? null;
}

/** A courtesy grant this referral created (`reason = referral:<id>`), for a stale in-flight claim. */
export async function findCourtesyGrantByReason(input: {
    readonly tx: DrizzleClient;
    readonly reason: string;
}): Promise<{ readonly id: string; readonly endsAt: Date } | null> {
    const [row] = await input.tx
        .select({ id: courtesyGrants.id, endsAt: courtesyGrants.endsAt })
        .from(courtesyGrants)
        .where(eq(courtesyGrants.reason, input.reason))
        .limit(1);
    return row ?? null;
}

/** The earliest executed refund of a payment (its event time), or `null`. */
export async function readFirstExecutedRefundAt(input: {
    readonly tx: DrizzleClient;
    readonly paymentId: string;
}): Promise<Date | null> {
    const [row] = await input.tx
        .select({ executedAt: refunds.executedAt })
        .from(refunds)
        .where(
            and(
                eq(refunds.paymentId, input.paymentId),
                eq(refunds.status, 'EXECUTED'),
                isNotNull(refunds.executedAt)
            )
        )
        .orderBy(asc(refunds.executedAt))
        .limit(1);
    return row?.executedAt ?? null;
}

/**
 * The charge P1 would have run the referral step on: the referee's earliest
 * credited PRINCIPAL charge credited once the referral existed (the step only
 * runs for a payer who already has a referral). `covered_period.credited_at` is
 * P1's credit clock, the same instant P1 stores as `first_charge_at`.
 *
 * - `isFirstCharge` mirrors P1's ledger read: no earlier credited period on the
 *   same subscription.
 * - `hadPriorSubscription` mirrors `readHadPriorSubscription` as it read at
 *   credit time: another subscription paid by provider payment BEFORE it, so a
 *   subscription paid later never turns a late repair into `PRIOR_SUBSCRIBER`.
 */
export async function readRefereeFirstCharge(input: {
    readonly tx: DrizzleClient;
    readonly refereeUserId: string;
    readonly since: Date;
}): Promise<{
    readonly paymentId: string;
    readonly subscriptionId: string;
    readonly creditedAt: Date;
    readonly isFirstCharge: boolean;
    readonly hadPriorSubscription: boolean;
} | null> {
    const [first] = await input.tx
        .select({
            paymentId: payments.id,
            subscriptionId: subscriptions.id,
            creditedAt: coveredPeriods.creditedAt
        })
        .from(coveredPeriods)
        .innerJoin(payments, eq(payments.id, coveredPeriods.paymentId))
        .innerJoin(subscriptions, eq(subscriptions.id, coveredPeriods.subscriptionId))
        .where(
            and(
                eq(subscriptions.userId, input.refereeUserId),
                eq(subscriptions.class, 'PRINCIPAL'),
                gte(coveredPeriods.creditedAt, input.since)
            )
        )
        .orderBy(asc(coveredPeriods.creditedAt), asc(coveredPeriods.id))
        .limit(1);
    if (!first?.creditedAt) return null;
    const [earlierOnSame] = await input.tx
        .select({ id: coveredPeriods.id })
        .from(coveredPeriods)
        .where(
            and(
                eq(coveredPeriods.subscriptionId, first.subscriptionId),
                lt(coveredPeriods.creditedAt, first.creditedAt)
            )
        )
        .limit(1);
    const [prior] = await input.tx
        .select({ id: coveredPeriods.id })
        .from(coveredPeriods)
        .innerJoin(subscriptions, eq(subscriptions.id, coveredPeriods.subscriptionId))
        .where(
            and(
                eq(subscriptions.userId, input.refereeUserId),
                ne(subscriptions.id, first.subscriptionId),
                isNotNull(coveredPeriods.paymentId),
                lt(coveredPeriods.creditedAt, first.creditedAt)
            )
        )
        .limit(1);
    return {
        paymentId: first.paymentId,
        subscriptionId: first.subscriptionId,
        creditedAt: first.creditedAt,
        isFirstCharge: earlierOnSame === undefined,
        hadPriorSubscription: prior !== undefined
    };
}

/** Ids of the sweep's work lists, oldest first, each capped at `limit`. */
export async function listReferralWork(input: {
    readonly tx: DrizzleClient;
    readonly limit: number;
}): Promise<{
    readonly signedUpWithCharge: readonly string[];
    readonly qualifying: readonly string[];
    readonly qualifiedWithoutReward: readonly string[];
    readonly pendingRewards: readonly string[];
}> {
    const { tx, limit } = input;
    const signedUp = await tx
        .select({ id: referrals.id })
        .from(referrals)
        .where(
            and(
                eq(referrals.status, 'SIGNED_UP'),
                sql`EXISTS (SELECT 1 FROM ${coveredPeriods} cp
                    JOIN ${subscriptions} s ON s.id = cp.subscription_id
                    WHERE s.user_id = ${referrals.refereeUserId}
                      AND s.class = 'PRINCIPAL'
                      AND cp.payment_id IS NOT NULL
                      AND cp.credited_at >= ${referrals.createdAt})`
            )
        )
        .orderBy(asc(referrals.createdAt), asc(referrals.id))
        .limit(limit);
    const qualifying = await tx
        .select({ id: referrals.id })
        .from(referrals)
        .where(eq(referrals.status, 'QUALIFYING'))
        .orderBy(asc(referrals.firstChargeAt), asc(referrals.id))
        .limit(limit);
    const qualified = await tx
        .select({ id: referrals.id })
        .from(referrals)
        .where(
            and(
                eq(referrals.status, 'QUALIFIED'),
                sql`NOT EXISTS (SELECT 1 FROM ${referralRewards} rr WHERE rr.referral_id = ${referrals.id})`
            )
        )
        .orderBy(asc(referrals.qualifiedAt), asc(referrals.id))
        .limit(limit);
    const pending = await tx
        .select({ referralId: referralRewards.referralId })
        .from(referralRewards)
        .where(eq(referralRewards.status, 'PENDING_APPLICATION'))
        .orderBy(asc(referralRewards.createdAt), asc(referralRewards.id))
        .limit(limit);
    return {
        signedUpWithCharge: signedUp.map((row) => row.id),
        qualifying: qualifying.map((row) => row.id),
        qualifiedWithoutReward: qualified.map((row) => row.id),
        pendingRewards: pending.map((row) => row.referralId)
    };
}
