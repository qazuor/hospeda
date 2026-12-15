/**
 * Applies one `PENDING_APPLICATION` referral reward (HOS-3060, spec §7.4 steps
 * 3-4): the first attempt right after the reward is created, and every retry of
 * a banked month afterwards.
 *
 * Reserve → call → confirm (HOS-3059 contract). The MercadoPago pause inside
 * `grantTemporaryCourtesy` is an HTTP call, so no referral lock is held across
 * it:
 *
 * 1. **Reserve** (transaction 1): lock `referral` then `referral_reward`, both
 *    `FOR NO KEY UPDATE`, re-read the status, pick the target and write an
 *    in-flight claim (`last_refusal_reason = IN_FLIGHT:…`, `last_attempt_at`).
 *    A second sweep sees the fresh claim and leaves the row alone, so two
 *    sweeps never call the provider for the same reward.
 * 2. **Call** the courtesy or the trial extension, outside any lock.
 * 3. **Confirm** (transaction 2): same locks, same order. The update is
 *    conditional on `status = 'PENDING_APPLICATION'` AND the claim still being
 *    ours: an admin void that landed during the call wins, and the outcome is
 *    logged instead of written.
 *
 * A claim older than {@link REFERRAL_CLAIM_STALE_MS} belongs to a sweep that
 * died mid-call, and it always resumes the target it recorded, never a re-pick.
 * A trial claim calls `extendTrial` again with the recorded vertical and the
 * same redemption key, which answers `ACCEPTED` on a replay and applies it
 * otherwise. A courtesy claim is retried only when no courtesy grant
 * carries this referral's reason; otherwise it is confirmed from that grant.
 * When the grant cannot be found (the call may have EXTENDED an existing
 * courtesy, whose reason is not ours) the row is left untouched and logged:
 * granting twice is worse than a month an operator must settle by hand.
 *
 * @module referral-reward-application
 */
import {
    type Clock,
    VerticalSchema,
    type VerticalsForBilling
} from '@repo/billing-verticals-contract';
import type { DrizzleClient, SelectReferral, SelectReferralReward } from '@repo/db';
import { and, eq, getDb, referralRewards, SYSTEM_USER_ID } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import type { ReferralRewardKind } from '@repo/schemas';
import type { CoverageNotices } from '../payment/payment-ports.js';
import { grantTemporaryCourtesy } from '../subscription/grant-temporary-courtesy.service.js';
import {
    classifyCourtesyResult,
    classifyTrialResult,
    pickReferralRewardTarget,
    REFERRAL_TRIAL_DAYS_PER_MONTH,
    type ReferralRewardAttemptOutcome
} from './referral-reward-decisions';
import { enqueueReferralRewardMail } from './referral-reward-mail';
import {
    findCourtesyGrantByReason,
    findCourtesyTargetSubscription,
    findRunningTrial,
    findTrialId,
    lockReferralById,
    lockRewardOfReferral,
    readUserActive
} from './referral-reward-store';

const logger = createLogger('referral-reward-application');

/** Prefix of the in-flight claim written in `last_refusal_reason`. */
export const REFERRAL_CLAIM_PREFIX = 'IN_FLIGHT:' as const;

/** Age after which an in-flight claim is treated as abandoned by a dead sweep. */
export const REFERRAL_CLAIM_STALE_MS = 30 * 60 * 1000;

/** Ports of the reward engine. */
export interface ReferralRewardPorts {
    readonly clock: Clock;
    readonly provider: PaymentProvider;
    readonly extendTrial: VerticalsForBilling['extendTrial'];
    readonly coverageNotices?: CoverageNotices;
    /** Seam for tests; production uses {@link grantTemporaryCourtesy}. */
    readonly grantCourtesy?: typeof grantTemporaryCourtesy;
}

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
              | 'SUPERSEDED';
      };

/** The reason a courtesy month carries, also how a stale claim finds its grant. */
export function referralCourtesyReason(referralId: string): string {
    return `referral:${referralId}`;
}

/** The redemption key of a trial extension (spec §7.4), idempotent per referral. */
export function referralRedemptionKey(referralId: string): string {
    return `referral:${referralId}`;
}

type Claim =
    | { readonly kind: 'COURTESY'; readonly subscriptionId: string }
    | { readonly kind: 'TRIAL'; readonly vertical: string };

function claimMarker(claim: Claim): string {
    return claim.kind === 'COURTESY'
        ? `${REFERRAL_CLAIM_PREFIX}COURTESY:${claim.subscriptionId}`
        : `${REFERRAL_CLAIM_PREFIX}TRIAL:${claim.vertical}`;
}

function readClaim(marker: string | null): Claim | null {
    if (!marker?.startsWith(REFERRAL_CLAIM_PREFIX)) return null;
    const [kind, value] = marker.slice(REFERRAL_CLAIM_PREFIX.length).split(':');
    if (!value) return null;
    if (kind === 'COURTESY') return { kind, subscriptionId: value };
    if (kind === 'TRIAL') return { kind, vertical: value };
    return null;
}

type Reservation =
    | { readonly step: 'DONE'; readonly result: ApplyReferralRewardResult }
    | {
          readonly step: 'CALL';
          readonly claim: Claim;
          readonly marker: string;
          readonly reward: SelectReferralReward;
          readonly referral: SelectReferral;
      };

/** Writes a banked attempt (no provider call) and the first mail, under the caller's locks. */
async function bankWithoutCall(input: {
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
    if (input.mail)
        await enqueueReferralRewardMail({
            tx: input.tx,
            referralId: input.referral.id,
            referrerUserId: input.referral.referrerUserId,
            refereeUserId: input.referral.refereeUserId,
            rewardKind: 'BANKED_MONTH',
            months: input.reward.months
        });
    return { outcome: 'BANKED', reason: input.reason };
}

/** Writes the outcome of an attempt, conditional on the claim still being ours. */
async function confirm(input: {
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
        const log = applied ? logger.error.bind(logger) : logger.warn.bind(logger);
        log(
            {
                referralId: referral.id,
                rewardId: reward.id,
                attempt: attempt.action,
                ...(attempt.action === 'APPLY_COURTESY'
                    ? { courtesyGrantId: attempt.courtesyGrantId }
                    : {})
            },
            applied
                ? 'Referral reward changed during the provider call (admin void wins); the applied benefit needs manual review'
                : 'Referral reward changed during the provider call; outcome discarded'
        );
        return { outcome: 'SKIPPED', reason: 'SUPERSEDED' };
    }
    await enqueueReferralRewardMail({
        tx,
        referralId: referral.id,
        referrerUserId: referral.referrerUserId,
        refereeUserId: referral.refereeUserId,
        rewardKind: kind,
        months: reward.months,
        ...(attempt.action === 'APPLY_TRIAL' ? { trialDays: attempt.days } : {}),
        ...(attempt.action === 'APPLY_COURTESY' ? { resumeOn: attempt.endsAt } : {})
    });
    if (attempt.action === 'BANK') return { outcome: 'BANKED', reason: attempt.reason };
    return {
        outcome: 'APPLIED',
        kind: attempt.action === 'APPLY_COURTESY' ? 'COURTESY_MONTH' : 'TRIAL_EXTENSION'
    };
}

/** Transaction 1: lock, re-read, decide, claim. */
async function reserve(input: {
    readonly referralId: string;
    readonly now: Date;
}): Promise<Reservation> {
    const { now } = input;
    return getDb().transaction(async (tx): Promise<Reservation> => {
        const referral = await lockReferralById({ tx, referralId: input.referralId });
        if (!referral)
            return { step: 'DONE', result: { outcome: 'SKIPPED', reason: 'NOT_PENDING' } };
        const reward = await lockRewardOfReferral({ tx, referralId: referral.id });
        if (reward?.status !== 'PENDING_APPLICATION')
            return { step: 'DONE', result: { outcome: 'SKIPPED', reason: 'NOT_PENDING' } };
        if (referral.status === 'VOIDED')
            return { step: 'DONE', result: { outcome: 'SKIPPED', reason: 'REFERRAL_VOIDED' } };
        const firstAttempt = reward.lastAttemptAt === null;
        const previous = readClaim(reward.lastRefusalReason);
        if (previous) {
            const age = now.getTime() - (reward.lastAttemptAt?.getTime() ?? 0);
            if (age < REFERRAL_CLAIM_STALE_MS)
                return {
                    step: 'DONE',
                    result: { outcome: 'SKIPPED', reason: 'CLAIMED_ELSEWHERE' }
                };
            if (previous.kind === 'COURTESY') {
                const grant = await findCourtesyGrantByReason({
                    tx,
                    reason: referralCourtesyReason(referral.id)
                });
                if (!grant) {
                    logger.error(
                        { referralId: referral.id, rewardId: reward.id },
                        'Stale courtesy claim with no grant of this referral; left for manual review to never grant twice'
                    );
                    return {
                        step: 'DONE',
                        result: { outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' }
                    };
                }
                const result = await confirm({
                    tx,
                    referral,
                    reward,
                    marker: reward.lastRefusalReason ?? '',
                    attempt: {
                        action: 'APPLY_COURTESY',
                        courtesyGrantId: grant.id,
                        endsAt: grant.endsAt
                    },
                    trialVertical: null,
                    now
                });
                return { step: 'DONE', result };
            }
            // A stale TRIAL claim resumes the SAME target, never a re-pick: the dead
            // sweep's extension may have committed, and a referrer who started paying
            // since would otherwise get a courtesy month on top. The same redemption
            // key answers ACCEPTED on a replay, or applies it now if it never did; a
            // rejection proves it was never redeemed, so only then may a later run
            // pick another target.
            const marker = claimMarker(previous);
            await tx
                .update(referralRewards)
                .set({ lastAttemptAt: now, lastRefusalReason: marker, updatedAt: now })
                .where(eq(referralRewards.id, reward.id));
            return { step: 'CALL', claim: previous, marker, reward, referral };
        }
        const active = await readUserActive({ tx, userId: referral.referrerUserId, now });
        const courtesySubscriptionId = active
            ? await findCourtesyTargetSubscription({ tx, userId: referral.referrerUserId })
            : null;
        const trial =
            active && !courtesySubscriptionId
                ? await findRunningTrial({ tx, userId: referral.referrerUserId, now })
                : null;
        const target = pickReferralRewardTarget({
            active,
            courtesySubscriptionId,
            trialVertical: trial?.vertical ?? null
        });
        if (target.kind === 'NONE') {
            const result = await bankWithoutCall({
                tx,
                referral,
                reward,
                reason: target.reason,
                now,
                mail: firstAttempt && active
            });
            return { step: 'DONE', result };
        }
        const claim: Claim =
            target.kind === 'COURTESY'
                ? { kind: 'COURTESY', subscriptionId: target.subscriptionId }
                : { kind: 'TRIAL', vertical: target.vertical };
        const marker = claimMarker(claim);
        await tx
            .update(referralRewards)
            .set({ lastAttemptAt: now, lastRefusalReason: marker, updatedAt: now })
            .where(eq(referralRewards.id, reward.id));
        return { step: 'CALL', claim, marker, reward, referral };
    });
}

/** Step 2: the provider or verticals call, with no lock held. */
async function call(input: {
    readonly claim: Claim;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly ports: ReferralRewardPorts;
}): Promise<ReferralRewardAttemptOutcome> {
    const { claim, referral, reward, ports } = input;
    try {
        if (claim.kind === 'COURTESY') {
            const grant = ports.grantCourtesy ?? grantTemporaryCourtesy;
            const result = await grant(
                {
                    subscriptionId: claim.subscriptionId,
                    months: reward.months,
                    grantedBy: SYSTEM_USER_ID,
                    reason: referralCourtesyReason(referral.id)
                },
                {
                    provider: ports.provider,
                    clock: ports.clock,
                    ...(ports.coverageNotices ? { coverageNotices: ports.coverageNotices } : {})
                }
            );
            return classifyCourtesyResult(result);
        }
        const days = reward.months * REFERRAL_TRIAL_DAYS_PER_MONTH;
        const response = await ports.extendTrial({
            userId: referral.referrerUserId,
            vertical: VerticalSchema.parse(claim.vertical),
            days,
            redemptionKey: referralRedemptionKey(referral.id)
        });
        return classifyTrialResult({ response, days });
    } catch (error) {
        logger.error(
            {
                referralId: referral.id,
                rewardId: reward.id,
                target: claim.kind,
                errorName: error instanceof Error ? error.name : typeof error,
                errorMessage: error instanceof Error ? error.message : String(error)
            },
            'Referral reward application failed; the month stays banked and is retried'
        );
        return { action: 'BANK', reason: `${claim.kind}_ERROR` };
    }
}

/**
 * Applies one pending reward: reserve under the locks, call outside them,
 * confirm under them again.
 *
 * @param input.referralId - The referral whose reward is pending
 * @param ports - Clock, provider, trial extension and coverage notices
 * @returns What the attempt did
 */
export async function applyPendingReferralReward(
    input: { readonly referralId: string },
    ports: ReferralRewardPorts
): Promise<ApplyReferralRewardResult> {
    const reservation = await reserve({ referralId: input.referralId, now: ports.clock.now() });
    if (reservation.step === 'DONE') return reservation.result;
    const attempt = await call({
        claim: reservation.claim,
        referral: reservation.referral,
        reward: reservation.reward,
        ports
    });
    const now = ports.clock.now();
    return getDb().transaction(async (tx) => {
        const referral = await lockReferralById({ tx, referralId: input.referralId });
        const reward = referral
            ? await lockRewardOfReferral({ tx, referralId: referral.id })
            : null;
        if (!referral || !reward) return { outcome: 'SKIPPED', reason: 'SUPERSEDED' } as const;
        return confirm({
            tx,
            referral,
            reward,
            marker: reservation.marker,
            attempt,
            trialVertical: reservation.claim.kind === 'TRIAL' ? reservation.claim.vertical : null,
            now
        });
    });
}
