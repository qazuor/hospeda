/**
 * The write side of a referral reward attempt (HOS-3060): banking without a
 * call, and the confirmation of a call's outcome. Both run under the referral
 * and reward locks of the caller's transaction.
 *
 * @module referral-reward-confirm
 */
import type { DrizzleClient, SelectReferral, SelectReferralReward } from '@repo/db';
import { and, eq, referralRewards } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ReferralRewardKind } from '@repo/schemas';
import { enqueueReferralProgressMailIsolated } from './referral-progress-mail';
import {
    isDurableBankReason,
    type ReferralRewardAttemptOutcome
} from './referral-reward-decisions';
import { enqueueReferralRewardMail } from './referral-reward-mail';
import { findTrialId } from './referral-reward-store';

const logger = createLogger('referral-reward-application');

/** Result of one application attempt. */
export type ApplyReferralRewardResult =
    | { readonly outcome: 'APPLIED'; readonly kind: 'COURTESY_MONTH' | 'TRIAL_EXTENSION' }
    | { readonly outcome: 'BANKED'; readonly reason: string }
    | {
          readonly outcome: 'SKIPPED';
          readonly reason:
              | 'NOT_PENDING'
              | 'REFERRAL_VOIDED'
              | 'CLAIMED_ELSEWHERE'
              | 'STUCK_IN_FLIGHT'
              | 'CALL_FAILED'
              | 'SUPERSEDED';
      };

/**
 * Writes a banked attempt (no provider call) under the caller's locks; a durable
 * reason also sends the `MONTH_BANKED` progress mail (once per referral).
 */
export async function bankWithoutCall(input: {
    readonly tx: DrizzleClient;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly reason: string;
    readonly now: Date;
    readonly mail: boolean;
}): Promise<ApplyReferralRewardResult> {
    await input.tx
        .update(referralRewards)
        .set({ lastAttemptAt: input.now, lastRefusalReason: input.reason, updatedAt: input.now })
        .where(
            and(
                eq(referralRewards.id, input.reward.id),
                eq(referralRewards.status, 'PENDING_APPLICATION')
            )
        );
    if (input.mail && isDurableBankReason(input.reason))
        await bankedMail({
            tx: input.tx,
            referral: input.referral,
            reward: input.reward,
            reason: input.reason
        });
    return { outcome: 'BANKED', reason: input.reason };
}

/**
 * The `MONTH_BANKED` progress mail (HOS-3103) of a durable bank, in a savepoint
 * of the caller's transaction: a failed enqueue never undoes the bank.
 */
async function bankedMail(input: {
    readonly tx: DrizzleClient;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly reason: string;
}): Promise<void> {
    await enqueueReferralProgressMailIsolated({
        db: input.tx,
        referralId: input.referral.id,
        referrerUserId: input.referral.referrerUserId,
        refereeUserId: input.referral.refereeUserId,
        kind: 'MONTH_BANKED',
        banked: { reason: input.reason, months: input.reward.months }
    });
}

/**
 * Logs a confirmation that found the claim no longer ours, by what the locked
 * row says happened: only an admin void over an applied benefit is an error.
 */
function logSuperseded(input: {
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly attempt: ReferralRewardAttemptOutcome;
    readonly applied: boolean;
}): void {
    const { referral, reward, attempt, applied } = input;
    const context = {
        referralId: referral.id,
        rewardId: reward.id,
        attempt: attempt.action,
        rewardStatus: reward.status,
        ...(attempt.action === 'APPLY_COURTESY' ? { courtesyGrantId: attempt.courtesyGrantId } : {})
    };
    if (reward.status === 'VOIDED' && applied) {
        logger.error(
            context,
            'Referral reward voided by an admin during the provider call; the applied benefit needs manual review'
        );
        return;
    }
    if (reward.status === 'APPLIED') {
        logger.info(
            context,
            'Referral reward already applied by another attempt; outcome discarded'
        );
        return;
    }
    logger.warn(context, 'Referral reward claimed again during the call; outcome discarded');
}

/** Writes the outcome of an attempt, conditional on the claim still being ours. */
export async function confirmReferralAttempt(input: {
    readonly tx: DrizzleClient;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly marker: string;
    readonly attempt: ReferralRewardAttemptOutcome;
    readonly trialVertical: string | null;
    readonly now: Date;
}): Promise<ApplyReferralRewardResult> {
    const { tx, referral, reward, attempt, now } = input;
    const applied = attempt.action !== 'BANK';
    const kind: ReferralRewardKind =
        attempt.action === 'APPLY_COURTESY'
            ? 'COURTESY_MONTH'
            : attempt.action === 'APPLY_TRIAL'
              ? 'TRIAL_EXTENSION'
              : 'BANKED_MONTH';
    const trialId =
        attempt.action === 'APPLY_TRIAL' && input.trialVertical
            ? await findTrialId({
                  tx,
                  userId: referral.referrerUserId,
                  vertical: input.trialVertical
              })
            : null;
    const [written] = await tx
        .update(referralRewards)
        .set({
            kind,
            lastAttemptAt: now,
            updatedAt: now,
            ...(attempt.action === 'BANK'
                ? { lastRefusalReason: attempt.reason }
                : {
                      status: 'APPLIED',
                      appliedAt: now,
                      lastRefusalReason: null,
                      ...(attempt.action === 'APPLY_COURTESY'
                          ? { courtesyGrantId: attempt.courtesyGrantId }
                          : { trialId })
                  })
        })
        .where(
            and(
                eq(referralRewards.id, reward.id),
                eq(referralRewards.status, 'PENDING_APPLICATION'),
                eq(referralRewards.lastRefusalReason, input.marker)
            )
        )
        .returning({ id: referralRewards.id });
    if (!written) {
        logSuperseded({ referral, reward, attempt, applied });
        return { outcome: 'SKIPPED', reason: 'SUPERSEDED' };
    }
    if (attempt.action === 'BANK') {
        if (isDurableBankReason(attempt.reason))
            await bankedMail({ tx, referral, reward, reason: attempt.reason });
        return { outcome: 'BANKED', reason: attempt.reason };
    }
    await enqueueReferralRewardMail({
        tx,
        referralId: referral.id,
        referrerUserId: referral.referrerUserId,
        refereeUserId: referral.refereeUserId,
        rewardKind: attempt.action === 'APPLY_COURTESY' ? 'COURTESY_MONTH' : 'TRIAL_EXTENSION',
        months: reward.months,
        ...(attempt.action === 'APPLY_TRIAL' ? { trialDays: attempt.days } : {}),
        ...(attempt.action === 'APPLY_COURTESY' && attempt.endsAt
            ? { resumeOn: attempt.endsAt }
            : {})
    });
    return {
        outcome: 'APPLIED',
        kind: attempt.action === 'APPLY_COURTESY' ? 'COURTESY_MONTH' : 'TRIAL_EXTENSION'
    };
}
