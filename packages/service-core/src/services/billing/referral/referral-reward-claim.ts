/**
 * The in-flight claim of a referral reward application (HOS-3060). The claim
 * lives in `referral_reward.last_refusal_reason` while a sweep calls the
 * provider or the verticals with no lock held, and `last_attempt_at` dates it.
 *
 * Marker formats:
 * - `IN_FLIGHT:COURTESY:<subscriptionId>:<liveGrantId|none>:<liveGrantMonths>:<nonce>`.
 *   The snapshot is the courtesy grant that was live on the subscription when
 *   the claim was written, and its months. A stale claim reads it to prove
 *   whether the dead call applied anything.
 * - `IN_FLIGHT:TRIAL:<vertical>:<nonce>`.
 *
 * The nonce makes every claim unique, so a confirmation can tell its own claim
 * from a later resume of the same target.
 *
 * A claim that cannot be resolved safely becomes `STUCK_IN_FLIGHT:<claim body>`.
 * The engine never re-picks a target for it, and the admin list flags it for
 * manual review.
 *
 * @module referral-reward-claim
 */

/** Prefix of the in-flight claim written in `last_refusal_reason`. */
export const REFERRAL_CLAIM_PREFIX = 'IN_FLIGHT:' as const;

/** Prefix of a claim the engine could not resolve safely; needs an operator. */
export const REFERRAL_STUCK_PREFIX = 'STUCK_IN_FLIGHT:' as const;

/**
 * Age after which an in-flight claim is treated as abandoned.
 *
 * Invariant (fenced lease): **stale ⇒ the original call has finished or been
 * fenced.** It holds because {@link REFERRAL_CALL_TIMEOUT_MS} is at most a third
 * of this window: past the call's deadline `grantTemporaryCourtesy` refuses to
 * commit (checked under the subscription row lock, right before its writes), so
 * by the time a claim is stale the old call can no longer write. Lowering this
 * value, or raising the timeout, breaks the invariant.
 */
export const REFERRAL_CLAIM_STALE_MS = 30 * 60 * 1000;

/**
 * Hard bound on one reward call (the courtesy, with its MercadoPago pause and
 * read-back, or the trial extension), counted from the claim.
 *
 * Invariant (fenced lease): must stay ≤ {@link REFERRAL_CLAIM_STALE_MS} / 3, so
 * **stale ⇒ the original call has finished or been fenced**. The engine stops
 * waiting for the call after this long (the claim is kept, as for a thrown
 * error), and the courtesy gets the same deadline as a fence: it neither starts
 * the provider pause nor commits after it. The HTTP pause itself cannot be
 * aborted (`PaymentProvider.pause` takes no signal); a pause MercadoPago
 * applied after the fence is left unrecorded, flagged with a reconciliation
 * mark, and re-applied idempotently by the retry on the same subscription.
 * Five minutes is far above a MercadoPago pause plus read-back (seconds) and
 * leaves a 25-minute margin between the fence and staleness.
 */
export const REFERRAL_CALL_TIMEOUT_MS = 5 * 60 * 1000;

const NO_GRANT = 'none';

/** A parsed in-flight claim. */
export type ReferralRewardClaim =
    | {
          readonly kind: 'COURTESY';
          readonly subscriptionId: string;
          /** The courtesy grant live on the subscription at claim time, or `null`. */
          readonly liveGrantId: string | null;
          /** That grant's `months` at claim time (`0` when there was none). */
          readonly liveGrantMonths: number;
          readonly nonce: string;
      }
    | { readonly kind: 'TRIAL'; readonly vertical: string; readonly nonce: string };

/**
 * Builds the marker of a claim.
 *
 * @param claim - The claim
 * @returns The `last_refusal_reason` value
 */
export function buildReferralClaimMarker(claim: ReferralRewardClaim): string {
    if (claim.kind === 'TRIAL')
        return `${REFERRAL_CLAIM_PREFIX}TRIAL:${claim.vertical}:${claim.nonce}`;
    return `${REFERRAL_CLAIM_PREFIX}COURTESY:${claim.subscriptionId}:${claim.liveGrantId ?? NO_GRANT}:${claim.liveGrantMonths}:${claim.nonce}`;
}

/**
 * Parses a claim marker.
 *
 * @param marker - `last_refusal_reason`
 * @returns `{ inFlight, claim }`: `inFlight` is true for any `IN_FLIGHT:` value;
 *   `claim` is `null` when the value is not a well-formed claim
 */
export function parseReferralClaimMarker(marker: string | null): {
    readonly inFlight: boolean;
    readonly claim: ReferralRewardClaim | null;
} {
    if (!marker?.startsWith(REFERRAL_CLAIM_PREFIX)) return { inFlight: false, claim: null };
    const parts = marker.slice(REFERRAL_CLAIM_PREFIX.length).split(':');
    if (parts[0] === 'TRIAL' && parts.length === 3 && parts[1] && parts[2])
        return { inFlight: true, claim: { kind: 'TRIAL', vertical: parts[1], nonce: parts[2] } };
    if (parts[0] === 'COURTESY' && parts.length === 5) {
        const [, subscriptionId, grant, months, nonce] = parts;
        const liveGrantMonths = Number(months);
        if (subscriptionId && grant && nonce && Number.isInteger(liveGrantMonths))
            return {
                inFlight: true,
                claim: {
                    kind: 'COURTESY',
                    subscriptionId,
                    liveGrantId: grant === NO_GRANT ? null : grant,
                    liveGrantMonths,
                    nonce
                }
            };
    }
    return { inFlight: true, claim: null };
}

/**
 * Whether a reward carries an in-flight claim younger than
 * {@link REFERRAL_CLAIM_STALE_MS}: a sweep may be calling the provider for it
 * right now, so nothing else may change the reward.
 *
 * @param input.lastRefusalReason - `referral_reward.last_refusal_reason`
 * @param input.lastAttemptAt - `referral_reward.last_attempt_at`
 * @param input.now - The caller's clock
 * @returns Whether the claim is fresh
 */
export function isReferralClaimFresh(input: {
    readonly lastRefusalReason: string | null;
    readonly lastAttemptAt: Date | null;
    readonly now: Date;
}): boolean {
    if (!input.lastRefusalReason?.startsWith(REFERRAL_CLAIM_PREFIX)) return false;
    if (!input.lastAttemptAt) return true;
    return input.now.getTime() - input.lastAttemptAt.getTime() < REFERRAL_CLAIM_STALE_MS;
}

/**
 * Whether a reward is stuck: an in-flight claim the engine could not resolve
 * without risking a double grant. An operator settles it.
 *
 * @param lastRefusalReason - `referral_reward.last_refusal_reason`
 * @returns Whether the reward needs manual review
 */
export function isReferralRewardStuck(lastRefusalReason: string | null): boolean {
    return lastRefusalReason?.startsWith(REFERRAL_STUCK_PREFIX) ?? false;
}
