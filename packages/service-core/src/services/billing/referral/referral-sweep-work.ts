/**
 * The work lists of the referral sweep (HOS-3060) and the rotation that keeps
 * them from starving.
 *
 * Every list is capped at `limit` and ordered so that rows the sweep has looked
 * at least recently come first. Rows that never resolve (an ineligible
 * referrer's `QUALIFIED` referral, a month banked for an annual-plan referrer,
 * a stuck claim) would otherwise sit at the head forever and push every fresh
 * row past the cap:
 *
 * - referrals rotate by `updated_at`, which {@link stampReferralEvaluated}
 *   moves on every evaluation, no-ops included;
 * - pending rewards rotate by `last_attempt_at ASC NULLS FIRST`, which every
 *   application attempt stamps, skips included.
 *
 * `SIGNED_UP` referrals are listed only when the repair would act: SQL keeps
 * just the ones whose referee's earliest PRINCIPAL charge since the referral is
 * the first charge of its subscription (what `decideReferralQualification`
 * would not answer `NONE` for), credited within
 * {@link REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS}.
 *
 * @module referral-sweep-work
 */
import type { DrizzleClient } from '@repo/db';
import { and, asc, eq, referralRewards, referrals, sql } from '@repo/db';

const DAY_MS = 86_400_000;

/**
 * How far back the sweep looks for a credited first charge whose qualification
 * step was lost. The step is lost at credit time and the sweep runs hourly, so
 * a lost step is repaired within the hour; 90 days covers a sweep outage of
 * almost three months with no unbounded scan of every `SIGNED_UP` row. A loss
 * older than that needs an operator.
 */
export const REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS = 90;

/** The sweep's work lists. */
export interface ReferralSweepWork {
    readonly signedUpWithCharge: readonly string[];
    readonly qualifying: readonly string[];
    readonly qualifiedWithoutReward: readonly string[];
    readonly pendingRewards: readonly string[];
}

/**
 * Ids of the sweep's work lists, least recently evaluated first, each capped at
 * `limit`.
 *
 * @param input.tx - Database or transaction
 * @param input.limit - Rows per list
 * @param input.now - The sweep's clock (bounds the qualification repair)
 * @returns The four lists
 */
export async function listReferralWork(input: {
    readonly tx: DrizzleClient;
    readonly limit: number;
    readonly now: Date;
}): Promise<ReferralSweepWork> {
    const { tx, limit } = input;
    const repairSince = new Date(
        input.now.getTime() - REFERRAL_QUALIFICATION_REPAIR_WINDOW_DAYS * DAY_MS
    );
    const signedUp = await tx
        .select({ id: referrals.id })
        .from(referrals)
        .where(
            and(
                eq(referrals.status, 'SIGNED_UP'),
                sql`EXISTS (
                    SELECT 1 FROM (
                        SELECT cp.subscription_id, cp.credited_at
                        FROM covered_period cp
                        JOIN payment p ON p.id = cp.payment_id
                        JOIN subscription s ON s.id = cp.subscription_id
                        WHERE s.user_id = ${referrals.refereeUserId}
                          AND s.class = 'PRINCIPAL'
                          AND cp.credited_at >= ${referrals.createdAt}
                        ORDER BY cp.credited_at ASC, cp.id ASC
                        LIMIT 1
                    ) f
                    WHERE f.credited_at >= ${repairSince.toISOString()}::timestamptz
                      AND NOT EXISTS (
                        SELECT 1 FROM covered_period e
                        WHERE e.subscription_id = f.subscription_id
                          AND e.credited_at < f.credited_at
                      )
                )`
            )
        )
        .orderBy(asc(referrals.updatedAt), asc(referrals.id))
        .limit(limit);
    const qualifying = await tx
        .select({ id: referrals.id })
        .from(referrals)
        .where(eq(referrals.status, 'QUALIFYING'))
        .orderBy(asc(referrals.updatedAt), asc(referrals.id))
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
        .orderBy(asc(referrals.updatedAt), asc(referrals.id))
        .limit(limit);
    const pending = await tx
        .select({ referralId: referralRewards.referralId })
        .from(referralRewards)
        .where(eq(referralRewards.status, 'PENDING_APPLICATION'))
        .orderBy(sql`${referralRewards.lastAttemptAt} ASC NULLS FIRST`, asc(referralRewards.id))
        .limit(limit);
    return {
        signedUpWithCharge: signedUp.map((row) => row.id),
        qualifying: qualifying.map((row) => row.id),
        qualifiedWithoutReward: qualified.map((row) => row.id),
        pendingRewards: pending.map((row) => row.referralId)
    };
}

/**
 * Marks a referral as evaluated by the sweep (`updated_at = now`) when the pass
 * changed nothing, so the rotation moves it behind rows not yet looked at.
 * Conditional on the status the pass read, so it never touches a row another
 * writer moved meanwhile.
 *
 * @param input.tx - The pass's transaction (the referral is locked in it)
 * @param input.referralId - The referral
 * @param input.status - The status the pass read under the lock
 * @param input.now - The sweep's clock
 */
export async function stampReferralEvaluated(input: {
    readonly tx: DrizzleClient;
    readonly referralId: string;
    readonly status: string;
    readonly now: Date;
}): Promise<void> {
    await input.tx
        .update(referrals)
        .set({ updatedAt: input.now })
        .where(and(eq(referrals.id, input.referralId), eq(referrals.status, input.status)));
}
