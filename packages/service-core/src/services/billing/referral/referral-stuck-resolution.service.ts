/**
 * Operator actions on a stuck referral reward (HOS-3105): "mark applied" and
 * "retry". A stuck reward is `PENDING_APPLICATION` with a `STUCK_IN_FLIGHT:`
 * claim, the "needs review" badge of the admin list.
 *
 * Both actions follow the reward engine's write contract:
 * - lock `referral` first, then `referral_reward`, both `FOR NO KEY UPDATE`,
 *   and decide only from the rows read under those locks;
 * - write conditionally on `status = 'PENDING_APPLICATION'` AND the claim
 *   marker read under the lock, so a write never lands on a claim that changed;
 * - hold no lock across an HTTP call (neither action calls the provider).
 *
 * A fresh in-flight claim answers `REFERRAL_REWARD_IN_FLIGHT`; any other reward
 * that is not stuck answers `REFERRAL_REWARD_NOT_STUCK`.
 *
 * @module referral-stuck-resolution.service
 */
import type { Clock } from '@repo/billing-verticals-contract';
import type { DrizzleClient, SelectReferral, SelectReferralReward } from '@repo/db';
import { and, courtesyGrants, eq, getDb, gte, referralRewards } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ReferralRewardKind } from '@repo/schemas';
import type { Actor } from '../../../types/index.js';
import {
    assertReferralAdminPermitted,
    referralAdminRejection
} from './referral-admin-authorization.js';
import { isReferralClaimFresh, type ReferralRewardClaim } from './referral-reward-claim.js';
import { confirmReferralAttempt } from './referral-reward-confirm.js';
import { referralCourtesyReason } from './referral-reward-resume.js';
import {
    findCourtesyGrantByReason,
    lockReferralById,
    lockRewardOfReferral,
    readHasOpenPause
} from './referral-reward-store.js';
import {
    decideStuckRewardRetry,
    parseStuckReferralClaim,
    planStuckRewardApplied
} from './referral-stuck-decisions.js';

const logger = createLogger('referral-stuck-resolution');

/** Input of both operator actions. */
export interface ResolveStuckReferralRewardInput {
    /** Must hold `BILLING_MANAGE_REFERRALS`. */
    readonly actor?: Actor;
    /** The stuck reward. */
    readonly rewardId: string;
}

/** Result of both operator actions. */
export interface ResolveStuckReferralRewardResult {
    readonly rewardId: string;
    readonly referralId: string;
    readonly status: 'APPLIED' | 'PENDING_APPLICATION';
    readonly kind: ReferralRewardKind;
    readonly resolvedAt: Date;
    readonly resolvedBy: string;
    /** The stuck marker the action settled, for the audit log. */
    readonly previousClaim: string;
    /** The courtesy grant linked by "mark applied", when there is one. */
    readonly courtesyGrantId: string | null;
}

/** The locked rows a stuck action works on. */
interface LockedStuckReward {
    readonly tx: DrizzleClient;
    readonly referral: SelectReferral;
    readonly reward: SelectReferralReward;
    /** The stuck marker, as read under the lock. */
    readonly marker: string;
    readonly claim: ReferralRewardClaim | null;
    readonly now: Date;
}

/**
 * Locks the reward's referral, then the reward, and checks it is stuck, then
 * runs `work` in the same transaction.
 */
async function withLockedStuckReward<T>(
    input: { readonly rewardId: string; readonly now: Date },
    work: (locked: LockedStuckReward) => Promise<T>
): Promise<T> {
    const { now } = input;
    return getDb().transaction(async (tx) => {
        // `referral_id` never changes, so the unlocked read only finds which
        // referral to lock first; every decision uses the rows read after it.
        const [found] = await tx
            .select({ referralId: referralRewards.referralId })
            .from(referralRewards)
            .where(eq(referralRewards.id, input.rewardId))
            .limit(1);
        const referral = found
            ? await lockReferralById({ tx, referralId: found.referralId })
            : null;
        const reward = referral
            ? await lockRewardOfReferral({ tx, referralId: referral.id })
            : null;
        if (!referral || reward?.id !== input.rewardId)
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_NOT_FOUND',
                message: 'Referral reward not found'
            });
        if (reward.status !== 'PENDING_APPLICATION')
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_NOT_STUCK',
                message: 'Only a stuck reward pending application can be resolved'
            });
        if (
            isReferralClaimFresh({
                lastRefusalReason: reward.lastRefusalReason,
                lastAttemptAt: reward.lastAttemptAt,
                now
            })
        )
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_IN_FLIGHT',
                message: 'The reward is being applied right now'
            });
        const parsed = parseStuckReferralClaim(reward.lastRefusalReason);
        if (!parsed.stuck || reward.lastRefusalReason === null)
            throw referralAdminRejection({
                reason: 'REFERRAL_REWARD_NOT_STUCK',
                message: 'The reward is not stuck; the sweep settles it on its own'
            });
        return work({
            tx,
            referral,
            reward,
            marker: reward.lastRefusalReason,
            claim: parsed.claim,
            now
        });
    });
}

/** The grant a courtesy claim recorded as live, read now, or `null`. */
async function readSnapshotGrant(input: {
    readonly tx: DrizzleClient;
    readonly claim: ReferralRewardClaim | null;
}): Promise<{ readonly id: string; readonly endsAt: Date } | null> {
    if (input.claim?.kind !== 'COURTESY' || !input.claim.liveGrantId) return null;
    const [row] = await input.tx
        .select({ id: courtesyGrants.id, endsAt: courtesyGrants.endsAt })
        .from(courtesyGrants)
        .where(eq(courtesyGrants.id, input.claim.liveGrantId))
        .limit(1);
    return row ?? null;
}

/**
 * "Mark applied": the operator verified in MercadoPago that the courtesy or
 * the trial extension landed. The engine's confirmation writes it, exactly as
 * for a call that answered: `APPLIED`, `applied_at`, the kind, the courtesy
 * grant link (or the trial), and the `referral.reward-earned` mail through its
 * dedup key (a mail already sent is not sent again). An `APPLIED` reward keeps
 * counting toward the annual cap.
 *
 * @param input - Actor and reward
 * @param ports.clock - Injected clock
 * @returns The resolution
 * @throws ServiceError with a referral admin rejection reason
 */
export async function markStuckReferralRewardApplied(
    input: ResolveStuckReferralRewardInput,
    ports: { readonly clock: Clock }
): Promise<ResolveStuckReferralRewardResult> {
    const actor = assertReferralAdminPermitted({ actor: input.actor });
    return withLockedStuckReward(
        { rewardId: input.rewardId, now: ports.clock.now() },
        async ({ tx, referral, reward, marker, claim, now }) => {
            const plan = planStuckRewardApplied({
                claim,
                months: reward.months,
                ownGrant: await findCourtesyGrantByReason({
                    tx,
                    reason: referralCourtesyReason(referral.id)
                }),
                snapshotGrant: await readSnapshotGrant({ tx, claim })
            });
            if (plan.action === 'REFUSE')
                throw referralAdminRejection({
                    reason: plan.reason,
                    message: 'The stuck claim cannot be read; void the reward instead'
                });
            const result = await confirmReferralAttempt({
                tx,
                referral,
                reward,
                marker,
                attempt: plan.attempt,
                trialVertical: plan.trialVertical,
                now
            });
            if (result.outcome !== 'APPLIED')
                throw referralAdminRejection({
                    reason: 'REFERRAL_REWARD_NOT_STUCK',
                    message: 'The reward changed while it was being resolved'
                });
            const courtesyGrantId =
                plan.attempt.action === 'APPLY_COURTESY' ? plan.attempt.courtesyGrantId : null;
            logger.info(
                {
                    referralId: referral.id,
                    rewardId: reward.id,
                    actorId: actor.id,
                    courtesyGrantId
                },
                'Stuck referral reward marked applied by an operator'
            );
            return {
                rewardId: reward.id,
                referralId: referral.id,
                status: 'APPLIED',
                kind: result.kind,
                resolvedAt: now,
                resolvedBy: actor.id,
                previousClaim: marker,
                courtesyGrantId
            };
        }
    );
}

/** Whether a courtesy grant appeared on the subscription since the reward was created. */
async function readGrantCreatedSince(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly since: Date;
}): Promise<boolean> {
    const [row] = await input.tx
        .select({ id: courtesyGrants.id })
        .from(courtesyGrants)
        .where(
            and(
                eq(courtesyGrants.subscriptionId, input.subscriptionId),
                gte(courtesyGrants.createdAt, input.since)
            )
        )
        .limit(1);
    return row !== undefined;
}

/**
 * "Retry": clears the claim so the next sweep picks a target again
 * (`last_attempt_at` is cleared too, which puts it first in the retry
 * rotation). Only allowed when the current state proves the dead call applied
 * nothing (see `decideStuckRewardRetry`); otherwise
 * `REFERRAL_REWARD_RETRY_UNSAFE`, and the operator checks MercadoPago and uses
 * "mark applied" or voids.
 *
 * @param input - Actor and reward
 * @param ports.clock - Injected clock
 * @returns The resolution
 * @throws ServiceError with a referral admin rejection reason
 */
export async function retryStuckReferralReward(
    input: ResolveStuckReferralRewardInput,
    ports: { readonly clock: Clock }
): Promise<ResolveStuckReferralRewardResult> {
    const actor = assertReferralAdminPermitted({ actor: input.actor });
    return withLockedStuckReward(
        { rewardId: input.rewardId, now: ports.clock.now() },
        async ({ tx, referral, reward, marker, claim, now }) => {
            const courtesy = claim?.kind === 'COURTESY' ? claim : null;
            const decision = decideStuckRewardRetry({
                claim,
                ownGrantFound:
                    (await findCourtesyGrantByReason({
                        tx,
                        reason: referralCourtesyReason(referral.id)
                    })) !== null,
                hasOpenPause: courtesy
                    ? await readHasOpenPause({ tx, subscriptionId: courtesy.subscriptionId })
                    : false,
                grantCreatedSinceReward: courtesy
                    ? await readGrantCreatedSince({
                          tx,
                          subscriptionId: courtesy.subscriptionId,
                          since: reward.createdAt
                      })
                    : false
            });
            if (decision.action === 'REFUSE')
                throw referralAdminRejection({
                    reason: decision.reason,
                    message:
                        decision.reason === 'REFERRAL_REWARD_CLAIM_UNREADABLE'
                            ? 'The stuck claim cannot be read; void the reward instead'
                            : 'The provider effect is unknown; verify it and mark the reward applied instead'
                });
            const [written] = await tx
                .update(referralRewards)
                .set({ lastRefusalReason: null, lastAttemptAt: null, updatedAt: now })
                .where(
                    and(
                        eq(referralRewards.id, reward.id),
                        eq(referralRewards.status, 'PENDING_APPLICATION'),
                        eq(referralRewards.lastRefusalReason, marker)
                    )
                )
                .returning({ id: referralRewards.id });
            if (!written)
                throw referralAdminRejection({
                    reason: 'REFERRAL_REWARD_NOT_STUCK',
                    message: 'The reward changed while it was being resolved'
                });
            logger.info(
                { referralId: referral.id, rewardId: reward.id, actorId: actor.id },
                'Stuck referral reward released for retry by an operator'
            );
            return {
                rewardId: reward.id,
                referralId: referral.id,
                status: 'PENDING_APPLICATION',
                kind: reward.kind as ReferralRewardKind,
                resolvedAt: now,
                resolvedBy: actor.id,
                previousClaim: marker,
                courtesyGrantId: null
            };
        }
    );
}
