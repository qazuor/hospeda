/**
 * Pure decisions of the two operator actions on a stuck referral reward
 * (HOS-3105): "mark applied" and "retry". The reads live in
 * `referral-stuck-resolution.service`; these functions only decide.
 *
 * A stuck reward is a `PENDING_APPLICATION` reward whose
 * `last_refusal_reason` is `STUCK_IN_FLIGHT:<claim body>`: the engine could not
 * prove whether its call applied anything (see `resolveStaleCourtesyClaim`).
 *
 * @module referral-stuck-decisions
 */
import {
    parseReferralClaimMarker,
    REFERRAL_CLAIM_PREFIX,
    REFERRAL_STUCK_PREFIX,
    type ReferralRewardClaim
} from './referral-reward-claim';
import {
    REFERRAL_TRIAL_DAYS_PER_MONTH,
    type ReferralRewardAttemptOutcome,
    resolveStaleCourtesyClaim
} from './referral-reward-decisions';

/**
 * The claim a stuck marker carries. The engine writes a stuck marker as the
 * in-flight marker with its prefix swapped, so the body parses as a claim.
 *
 * @param marker - `referral_reward.last_refusal_reason`
 * @returns `{ stuck, claim }`: `stuck` is false for anything that is not a
 *   stuck marker; `claim` is `null` when the body is not a well-formed claim
 */
export function parseStuckReferralClaim(marker: string | null): {
    readonly stuck: boolean;
    readonly claim: ReferralRewardClaim | null;
} {
    if (!marker?.startsWith(REFERRAL_STUCK_PREFIX)) return { stuck: false, claim: null };
    const body = marker.slice(REFERRAL_STUCK_PREFIX.length);
    return {
        stuck: true,
        claim: parseReferralClaimMarker(`${REFERRAL_CLAIM_PREFIX}${body}`).claim
    };
}

/** Why an operator action on a stuck reward is refused. */
export type StuckRewardRefusal =
    | 'REFERRAL_REWARD_RETRY_UNSAFE'
    | 'REFERRAL_REWARD_CLAIM_UNREADABLE';

/** What "retry" does with a stuck reward. */
export type StuckRewardRetryDecision =
    | { readonly action: 'RETRY' }
    | { readonly action: 'REFUSE'; readonly reason: StuckRewardRefusal };

/**
 * Decides whether a stuck reward may be retried. Retry clears the claim, so the
 * next sweep picks a target from scratch; it is only safe when the current
 * state PROVES the dead call applied nothing. Anything else is refused and the
 * operator verifies the provider and uses "mark applied" (or voids).
 *
 * - An unreadable claim: nothing is known, refused.
 * - A trial claim: refused. The engine never sticks one (a stale trial claim is
 *   replayed with the same redemption key), and clearing it would let the sweep
 *   pick a courtesy on top of an extension that may have landed.
 * - A courtesy claim: the engine's own rule (`resolveStaleCourtesyClaim`) must
 *   answer `RETRY_SAME_TARGET` today (no grant of this referral, the claim saw
 *   no live grant, no open pause), AND no courtesy grant may have appeared on
 *   that subscription since the reward was created. An S34 extension touches
 *   no provider and carries no key of ours, so a grant that appeared after the
 *   claim is the only trace a switched extension could leave; with none, the
 *   call can only have been S9, and S9 writes our grant.
 *
 * @param input.claim - The stuck claim, `null` when unreadable
 * @param input.ownGrantFound - A grant with reason `referral:<id>` exists
 * @param input.hasOpenPause - The claim's subscription has an open pause now
 * @param input.grantCreatedSinceReward - A courtesy grant on the claim's
 *   subscription was created at or after the reward
 * @returns The decision
 */
export function decideStuckRewardRetry(input: {
    readonly claim: ReferralRewardClaim | null;
    readonly ownGrantFound: boolean;
    readonly hasOpenPause: boolean;
    readonly grantCreatedSinceReward: boolean;
}): StuckRewardRetryDecision {
    const { claim } = input;
    if (!claim) return { action: 'REFUSE', reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE' };
    if (claim.kind === 'TRIAL') return { action: 'REFUSE', reason: 'REFERRAL_REWARD_RETRY_UNSAFE' };
    const engine = resolveStaleCourtesyClaim({
        ownGrantFound: input.ownGrantFound,
        snapshotGrantId: claim.liveGrantId,
        snapshotGrantMonths: claim.liveGrantMonths,
        snapshotGrantMonthsNow: null,
        hasOpenPause: input.hasOpenPause
    });
    if (engine.action !== 'RETRY_SAME_TARGET' || input.grantCreatedSinceReward)
        return { action: 'REFUSE', reason: 'REFERRAL_REWARD_RETRY_UNSAFE' };
    return { action: 'RETRY' };
}

/** What "mark applied" writes for a stuck reward. */
export type StuckRewardAppliedPlan =
    | {
          readonly action: 'APPLY';
          readonly attempt: Extract<
              ReferralRewardAttemptOutcome,
              { readonly action: 'APPLY_COURTESY' | 'APPLY_TRIAL' }
          >;
          /** The vertical of a trial extension, for the reward's `trial_id`. */
          readonly trialVertical: string | null;
      }
    | { readonly action: 'REFUSE'; readonly reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE' };

/**
 * Builds the outcome "mark applied" confirms, in the engine's own shape, so the
 * engine's confirmation writes it (kind, `applied_at`, the link, the mail).
 *
 * The link of a courtesy month: the grant of this referral when it exists (an
 * S9 that committed), else the grant the claim saw live (the S34 extension
 * target), else none. `null` is legitimate: MercadoPago may have paused after
 * the fence with no grant row written.
 *
 * @param input.claim - The stuck claim, `null` when unreadable
 * @param input.months - `referral_reward.months`
 * @param input.ownGrant - The grant with reason `referral:<id>`, or `null`
 * @param input.snapshotGrant - The grant the claim recorded as live, read now, or `null`
 * @returns The plan
 */
export function planStuckRewardApplied(input: {
    readonly claim: ReferralRewardClaim | null;
    readonly months: number;
    readonly ownGrant: { readonly id: string; readonly endsAt: Date } | null;
    readonly snapshotGrant: { readonly id: string; readonly endsAt: Date } | null;
}): StuckRewardAppliedPlan {
    const { claim } = input;
    if (!claim) return { action: 'REFUSE', reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE' };
    if (claim.kind === 'TRIAL')
        return {
            action: 'APPLY',
            attempt: { action: 'APPLY_TRIAL', days: input.months * REFERRAL_TRIAL_DAYS_PER_MONTH },
            trialVertical: claim.vertical
        };
    const grant = input.ownGrant ?? input.snapshotGrant;
    return {
        action: 'APPLY',
        attempt: {
            action: 'APPLY_COURTESY',
            courtesyGrantId: grant?.id ?? null,
            endsAt: grant?.endsAt ?? null
        },
        trialVertical: null
    };
}
