/**
 * Pure decisions of the referral reward engine (HOS-3060, spec §7.4). Nothing
 * here reads the database or the clock: the sweep reads the facts under its
 * locks and asks these functions what to do with them, so every branch is unit
 * tested without Postgres.
 *
 * @module referral-reward-decisions
 */
import type { GrantTemporaryCourtesyResult } from '../subscription/grant-temporary-courtesy.service.js';

/** One day in milliseconds, to turn `referral_program.hold_days` into an instant. */
const DAY_MS = 86_400_000;

/**
 * Days one rewarded month adds to a trial (spec §7.4: `reward_months * 30`,
 * D2: "+30 trial days"). A calendar conversion, not a commercial value: the
 * number of months comes from `referral_program.reward_months`.
 */
export const REFERRAL_TRIAL_DAYS_PER_MONTH = 30 as const;

/**
 * What the hold (D4) says about a `QUALIFYING` referral.
 *
 * - `QUALIFY`: the referee has a second credited PRINCIPAL charge after the
 *   first one, or `first_charge_at + hold_days` has passed.
 * - `WAIT`: neither has happened yet.
 * - `MISSING_FIRST_CHARGE`: the row has no `first_charge_at`, which the
 *   qualification always writes; the sweep logs it and leaves it alone.
 */
export type ReferralHoldDecision =
    | { readonly action: 'QUALIFY'; readonly via: 'SECOND_CHARGE' | 'HOLD_ELAPSED' }
    | { readonly action: 'WAIT' }
    | { readonly action: 'MISSING_FIRST_CHARGE' };

/**
 * Decides whether a `QUALIFYING` referral met the hold. The hold is measured by
 * time and charges, never by the cron having run (HOS-3057 M2): a refund or
 * chargeback inside the window is handled before this, by the void repair.
 *
 * @param input.firstChargeAt - `referral.first_charge_at`
 * @param input.holdDays - `referral_program.hold_days`
 * @param input.hasSecondCharge - Whether a second credited PRINCIPAL charge exists after it
 * @param input.now - The sweep's clock
 * @returns The hold decision
 */
export function decideReferralHold(input: {
    readonly firstChargeAt: Date | null;
    readonly holdDays: number;
    readonly hasSecondCharge: boolean;
    readonly now: Date;
}): ReferralHoldDecision {
    if (!input.firstChargeAt) return { action: 'MISSING_FIRST_CHARGE' };
    if (input.hasSecondCharge) return { action: 'QUALIFY', via: 'SECOND_CHARGE' };
    if (input.now.getTime() >= input.firstChargeAt.getTime() + input.holdDays * DAY_MS)
        return { action: 'QUALIFY', via: 'HOLD_ELAPSED' };
    return { action: 'WAIT' };
}

/** The referrer facts the reward decision reads under the referral lock. */
export interface ReferrerRewardFacts {
    /** Not soft-deleted and not under a live ban. */
    readonly active: boolean;
    /** D2 through `ReferralEligibilityReader.readFacts`: a PRINCIPAL in a title-emitting status. */
    readonly hasPayingSubscription: boolean;
    /** D2 through `ReferralEligibilityReader.readFacts`: a `TRIAL_ACTIVE` trial still running. */
    readonly hasRunningTrial: boolean;
}

/**
 * What a `QUALIFIED` referral turns into.
 *
 * - `HOLD_INELIGIBLE`: the referrer is deleted, banned, or neither paying nor
 *   in trial. Nothing is written: the referral stays `QUALIFIED` and is
 *   re-evaluated on every run, so a referrer who becomes eligible again is
 *   rewarded then, and no reward row consumes the cap meanwhile.
 * - `OVER_CAP`: the reward row is recorded `OVER_CAP` and nothing is granted.
 * - `REWARD`: the reward row is created `PENDING_APPLICATION` and applied.
 */
export type ReferralRewardDecision =
    | {
          readonly action: 'HOLD_INELIGIBLE';
          readonly reason: 'REFERRER_INACTIVE' | 'REFERRER_NOT_ELIGIBLE';
      }
    | { readonly action: 'OVER_CAP' }
    | { readonly action: 'REWARD' };

/**
 * Decides the reward of a `QUALIFIED` referral. Eligibility is checked before
 * the cap, so an ineligible referrer never records an `OVER_CAP` row either.
 *
 * The cap (D4, HOS-3058 decision): the months of the referrer's rewards created
 * in the last 365 days, `VOIDED` and `OVER_CAP` excluded, plus this reward's
 * months, may not exceed `annual_cap_months`. With the seeded values (1 month,
 * cap 6) the sixth reward is granted and the seventh is `OVER_CAP` (AC-14).
 *
 * @param input.referrer - The referrer facts
 * @param input.monthsInWindow - Months already counted against the cap
 * @param input.rewardMonths - `referral_program.reward_months`
 * @param input.annualCapMonths - `referral_program.annual_cap_months`
 * @returns The reward decision
 */
export function decideReferralReward(input: {
    readonly referrer: ReferrerRewardFacts;
    readonly monthsInWindow: number;
    readonly rewardMonths: number;
    readonly annualCapMonths: number;
}): ReferralRewardDecision {
    if (!input.referrer.active) return { action: 'HOLD_INELIGIBLE', reason: 'REFERRER_INACTIVE' };
    if (!input.referrer.hasPayingSubscription && !input.referrer.hasRunningTrial)
        return { action: 'HOLD_INELIGIBLE', reason: 'REFERRER_NOT_ELIGIBLE' };
    if (input.monthsInWindow + input.rewardMonths > input.annualCapMonths)
        return { action: 'OVER_CAP' };
    return { action: 'REWARD' };
}

/** Where a pending reward is aimed at, decided under the locks before any provider call. */
export type ReferralRewardTarget =
    | { readonly kind: 'COURTESY'; readonly subscriptionId: string }
    | { readonly kind: 'TRIAL'; readonly vertical: string }
    | { readonly kind: 'NONE'; readonly reason: 'REFERRER_INACTIVE' | 'NO_SUBSCRIPTION' };

/**
 * Picks the target of an application attempt (spec §7.4 step 3): a referrer
 * with a PRINCIPAL subscription gets the courtesy month, a referrer with only a
 * running trial gets the trial extension, and anybody else keeps the month
 * banked.
 *
 * @param input.active - Whether the referrer is neither deleted nor banned
 * @param input.courtesySubscriptionId - The referrer's PRINCIPAL the courtesy would land on
 * @param input.trialVertical - The vertical of the referrer's running trial
 * @returns The target
 */
export function pickReferralRewardTarget(input: {
    readonly active: boolean;
    readonly courtesySubscriptionId: string | null;
    readonly trialVertical: string | null;
}): ReferralRewardTarget {
    if (!input.active) return { kind: 'NONE', reason: 'REFERRER_INACTIVE' };
    if (input.courtesySubscriptionId)
        return { kind: 'COURTESY', subscriptionId: input.courtesySubscriptionId };
    if (input.trialVertical) return { kind: 'TRIAL', vertical: input.trialVertical };
    return { kind: 'NONE', reason: 'NO_SUBSCRIPTION' };
}

/** What one application attempt ended in, as the confirmation writes it. */
export type ReferralRewardAttemptOutcome =
    | {
          readonly action: 'APPLY_COURTESY';
          readonly courtesyGrantId: string;
          readonly endsAt: Date;
      }
    | { readonly action: 'APPLY_TRIAL'; readonly days: number }
    | { readonly action: 'BANK'; readonly reason: string };

/**
 * Maps `grantTemporaryCourtesy`'s answer to the reward (D1, spec §7.4):
 * `GRANTED`/`EXTENDED` apply the month; every refusal, `NOT_APPLIED` and
 * `LOST_RACE` keep it banked with the reason, and the next run retries it
 * (AC-13, AC-15).
 *
 * @param result - The courtesy service's result
 * @returns The attempt outcome
 */
export function classifyCourtesyResult(
    result: GrantTemporaryCourtesyResult
): ReferralRewardAttemptOutcome {
    switch (result.outcome) {
        case 'GRANTED':
        case 'EXTENDED':
            return {
                action: 'APPLY_COURTESY',
                courtesyGrantId: result.courtesyGrantId,
                endsAt: result.endsAt
            };
        case 'REFUSED':
            return { action: 'BANK', reason: `COURTESY_REFUSED:${result.reason}` };
        case 'NOT_APPLIED':
            return { action: 'BANK', reason: 'COURTESY_NOT_APPLIED' };
        case 'LOST_RACE':
            return { action: 'BANK', reason: 'COURTESY_LOST_RACE' };
    }
}

/**
 * Maps `extendTrial`'s answer to the reward: `ACCEPTED` (a fresh extension or
 * the replay of this referral's redemption key) applies it; a rejection keeps
 * the month banked with the reason.
 *
 * @param input.response - The verticals' answer
 * @param input.days - Days asked for
 * @returns The attempt outcome
 */
export function classifyTrialResult(input: {
    readonly response:
        | { readonly outcome: 'ACCEPTED' }
        | { readonly outcome: 'REJECTED'; readonly reason: string };
    readonly days: number;
}): ReferralRewardAttemptOutcome {
    if (input.response.outcome === 'ACCEPTED') return { action: 'APPLY_TRIAL', days: input.days };
    return { action: 'BANK', reason: `TRIAL_REJECTED:${input.response.reason}` };
}
