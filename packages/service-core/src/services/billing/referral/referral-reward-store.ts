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
    isNull,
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
    subscriptionPauses,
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
 * PRINCIPAL statuses worth asking the courtesy preflight about, in the order a
 * courtesy month is aimed at them: `ACTIVE` first (S9), then `PAUSED` (an S34
 * extension, or a customer pause the preflight refuses), then the rest, which
 * the preflight refuses with the reason the banked month records.
 */
const COURTESY_CANDIDATE_STATUSES = ['ACTIVE', 'PAUSED', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'];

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

/** The referrer's PRINCIPAL subscriptions a courtesy month may land on, in preference order. */
export async function listCourtesyCandidates(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<readonly string[]> {
    const rows = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, COURTESY_CANDIDATE_STATUSES),
                ne(subscriptions.paymentMethod, 'AGREEMENT')
            )
        )
        .orderBy(
            sql`CASE ${subscriptions.status} WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 ELSE 2 END`,
            asc(subscriptions.createdAt),
            asc(subscriptions.id)
        );
    return rows.map((row) => row.id);
}

/** The courtesy grant live on a subscription now (the one an S34 extension grows), or `null`. */
export async function readLiveCourtesyGrant(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly now: Date;
}): Promise<{ readonly id: string; readonly months: number } | null> {
    const [row] = await input.tx
        .select({ id: courtesyGrants.id, months: courtesyGrants.months })
        .from(courtesyGrants)
        .where(
            and(
                eq(courtesyGrants.subscriptionId, input.subscriptionId),
                isNull(courtesyGrants.balanceMonths),
                gt(courtesyGrants.endsAt, input.now)
            )
        )
        .limit(1);
    return row ?? null;
}

/** A courtesy grant by id with its months, or `null`. */
export async function readCourtesyGrantMonths(input: {
    readonly tx: DrizzleClient;
    readonly courtesyGrantId: string;
}): Promise<number | null> {
    const [row] = await input.tx
        .select({ months: courtesyGrants.months })
        .from(courtesyGrants)
        .where(eq(courtesyGrants.id, input.courtesyGrantId))
        .limit(1);
    return row?.months ?? null;
}

/** Whether the subscription has an open pause of any reason. */
export async function readHasOpenPause(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
}): Promise<boolean> {
    const [row] = await input.tx
        .select({ id: subscriptionPauses.id })
        .from(subscriptionPauses)
        .where(
            and(
                eq(subscriptionPauses.subscriptionId, input.subscriptionId),
                isNull(subscriptionPauses.actualEndAt)
            )
        )
        .limit(1);
    return row !== undefined;
}

/**
 * The referrer's running trial (the one ending first), or `null`.
 *
 * Deliberate exception (DEC-GRANT-002 entry for HOS-3060): billing reads the
 * `trial` table directly here. `VerticalsForBilling` offers `extendTrial` but no
 * trial read, and the referral eligibility reader only answers a boolean; the
 * engine needs the vertical to aim the extension at. The write still goes
 * through the contract's `extendTrial`.
 */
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
