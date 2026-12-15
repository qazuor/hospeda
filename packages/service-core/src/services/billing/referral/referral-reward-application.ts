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
 * A call that throws keeps its claim: the outcome is unknown (the commit may
 * have landed), so the target is never released for a re-pick. A claim older
 * than {@link REFERRAL_CLAIM_STALE_MS} belongs to a sweep that died or failed
 * mid-call, and it always resumes the target it recorded:
 *
 * - A trial claim calls `extendTrial` again with the recorded vertical and the
 *   same redemption key, which answers `ACCEPTED` on a replay and applies it
 *   otherwise.
 * - A courtesy claim is settled from the snapshot it recorded
 *   ({@link resolveStaleCourtesyClaim}): confirmed from this referral's grant,
 *   retried on the same subscription when the state proves nothing was
 *   applied, or marked `STUCK_IN_FLIGHT:` for an operator when it is
 *   ambiguous. Granting twice is worse than a month settled by hand.
 *
 * @module referral-reward-application
 */
import {
    type Clock,
    VerticalSchema,
    type VerticalsForBilling
} from '@repo/billing-verticals-contract';
import type { DrizzleClient, SelectReferral, SelectReferralReward } from '@repo/db';
import { eq, getDb, referralRewards, SYSTEM_USER_ID } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import type { CoverageNotices } from '../payment/payment-ports.js';
import { grantTemporaryCourtesy } from '../subscription/grant-temporary-courtesy.service.js';
import {
    buildReferralClaimMarker,
    isReferralClaimFresh,
    isReferralRewardStuck,
    parseReferralClaimMarker,
    REFERRAL_CLAIM_PREFIX,
    REFERRAL_STUCK_PREFIX,
    type ReferralRewardClaim
} from './referral-reward-claim';
import {
    type ApplyReferralRewardResult,
    bankWithoutCall,
    confirmReferralAttempt
} from './referral-reward-confirm';
import {
    classifyCourtesyResult,
    classifyTrialResult,
    REFERRAL_TRIAL_DAYS_PER_MONTH,
    type ReferralRewardAttemptOutcome
} from './referral-reward-decisions';
import {
    referralCourtesyReason,
    resolveStaleCourtesy,
    selectReferralRewardTarget
} from './referral-reward-resume';
import { lockReferralById, lockRewardOfReferral } from './referral-reward-store';

const logger = createLogger('referral-reward-application');

/** Ports of the reward engine. */
export interface ReferralRewardPorts {
    readonly clock: Clock;
    readonly provider: PaymentProvider;
    readonly extendTrial: VerticalsForBilling['extendTrial'];
    readonly coverageNotices?: CoverageNotices;
    /** Seam for tests; production uses {@link grantTemporaryCourtesy}. */
    readonly grantCourtesy?: typeof grantTemporaryCourtesy;
}

/** The redemption key of a trial extension (spec §7.4), idempotent per referral. */
export function referralRedemptionKey(referralId: string): string {
    return `referral:${referralId}`;
}

/** A fresh nonce, so every claim (and every resume of one) is a distinct marker. */
function newNonce(): string {
    return crypto.randomUUID();
}

type Reservation =
    | { readonly step: 'DONE'; readonly result: ApplyReferralRewardResult }
    | {
          readonly step: 'CALL';
          readonly claim: ReferralRewardClaim;
          readonly marker: string;
          readonly reward: SelectReferralReward;
          readonly referral: SelectReferral;
      };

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
        if (referral.status === 'VOIDED') {
            await stampAttempt({ tx, rewardId: reward.id, now });
            return { step: 'DONE', result: { outcome: 'SKIPPED', reason: 'REFERRAL_VOIDED' } };
        }
        if (isReferralRewardStuck(reward.lastRefusalReason)) {
            await stampAttempt({ tx, rewardId: reward.id, now });
            return { step: 'DONE', result: { outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' } };
        }
        const parsed = parseReferralClaimMarker(reward.lastRefusalReason);
        if (parsed.inFlight) {
            if (
                isReferralClaimFresh({
                    lastRefusalReason: reward.lastRefusalReason,
                    lastAttemptAt: reward.lastAttemptAt,
                    now
                })
            )
                return {
                    step: 'DONE',
                    result: { outcome: 'SKIPPED', reason: 'CLAIMED_ELSEWHERE' }
                };
            return resumeStaleClaim({ tx, referral, reward, claim: parsed.claim, now });
        }
        const target = await selectReferralRewardTarget({
            tx,
            userId: referral.referrerUserId,
            now
        });
        if (target.kind === 'NONE') {
            const result = await bankWithoutCall({
                tx,
                referral,
                reward,
                reason: target.reason,
                now,
                mail: target.reason !== 'REFERRER_INACTIVE'
            });
            return { step: 'DONE', result };
        }
        const claim: ReferralRewardClaim =
            target.kind === 'COURTESY'
                ? {
                      kind: 'COURTESY',
                      subscriptionId: target.subscriptionId,
                      liveGrantId: target.liveGrantId,
                      liveGrantMonths: target.liveGrantMonths,
                      nonce: newNonce()
                  }
                : { kind: 'TRIAL', vertical: target.vertical, nonce: newNonce() };
        return writeClaim({ tx, claim, reward, referral, now });
    });
}

/** Stamps `last_attempt_at` only, so the retry rotation moves past the row. */
async function stampAttempt(input: {
    readonly tx: DrizzleClient;
    readonly rewardId: string;
    readonly now: Date;
}): Promise<void> {
    await input.tx
        .update(referralRewards)
        .set({ lastAttemptAt: input.now })
        .where(eq(referralRewards.id, input.rewardId));
}

/** Writes a claim and hands the reservation to the call step. */
async function writeClaim(input: {
    readonly tx: DrizzleClient;
    readonly claim: ReferralRewardClaim;
    readonly reward: SelectReferralReward;
    readonly referral: SelectReferral;
    readonly now: Date;
}): Promise<Reservation> {
    const { tx, claim, reward, referral, now } = input;
    const marker = buildReferralClaimMarker(claim);
    await tx
        .update(referralRewards)
        .set({ lastAttemptAt: now, lastRefusalReason: marker, updatedAt: now })
        .where(eq(referralRewards.id, reward.id));
    return { step: 'CALL', claim, marker, reward, referral };
}

/**
 * Settles a claim whose sweep died or failed mid-call, always on the target it
 * recorded (see the module header).
 */
async function resumeStaleClaim(input: {
    readonly tx: DrizzleClient;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly claim: ReferralRewardClaim | null;
    readonly now: Date;
}): Promise<Reservation> {
    const { tx, referral, reward, claim, now } = input;
    // A stale TRIAL claim resumes the SAME target, never a re-pick: the dead
    // sweep's extension may have committed, and a referrer who started paying
    // since would otherwise get a courtesy month on top. The same redemption
    // key answers ACCEPTED on a replay, or applies it now if it never did.
    if (claim?.kind === 'TRIAL')
        return writeClaim({ tx, claim: { ...claim, nonce: newNonce() }, reward, referral, now });
    const resolution = claim
        ? await resolveStaleCourtesy({ tx, referralId: referral.id, claim, now })
        : ({ action: 'STUCK' } as const);
    if (resolution.action === 'CONFIRM_GRANT') {
        const result = await confirmReferralAttempt({
            tx,
            referral,
            reward,
            marker: reward.lastRefusalReason ?? '',
            attempt: {
                action: 'APPLY_COURTESY',
                courtesyGrantId: resolution.grant.id,
                endsAt: resolution.grant.endsAt
            },
            trialVertical: null,
            now
        });
        return { step: 'DONE', result };
    }
    if (resolution.action === 'RETRY_SAME_TARGET')
        return writeClaim({ tx, claim: resolution.claim, reward, referral, now });
    const body = (reward.lastRefusalReason ?? '').slice(REFERRAL_CLAIM_PREFIX.length);
    await tx
        .update(referralRewards)
        .set({
            lastAttemptAt: now,
            lastRefusalReason: `${REFERRAL_STUCK_PREFIX}${body}`,
            updatedAt: now
        })
        .where(eq(referralRewards.id, reward.id));
    logger.error(
        { referralId: referral.id, rewardId: reward.id, claim: reward.lastRefusalReason },
        'Stale courtesy claim is ambiguous; marked STUCK_IN_FLIGHT for manual review to never grant twice'
    );
    return { step: 'DONE', result: { outcome: 'SKIPPED', reason: 'STUCK_IN_FLIGHT' } };
}

/** Step 2: the provider or verticals call, with no lock held. */
async function call(input: {
    readonly claim: ReferralRewardClaim;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    readonly ports: ReferralRewardPorts;
}): Promise<ReferralRewardAttemptOutcome | { readonly action: 'CALL_FAILED' }> {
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
            'Referral reward call failed; the claim is kept and resumed on the same target once stale'
        );
        return { action: 'CALL_FAILED' };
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
    if (attempt.action === 'CALL_FAILED') return { outcome: 'SKIPPED', reason: 'CALL_FAILED' };
    const now = ports.clock.now();
    return getDb().transaction(async (tx) => {
        const referral = await lockReferralById({ tx, referralId: input.referralId });
        const reward = referral
            ? await lockRewardOfReferral({ tx, referralId: referral.id })
            : null;
        if (!referral || !reward) return { outcome: 'SKIPPED', reason: 'SUPERSEDED' } as const;
        return confirmReferralAttempt({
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
