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

/** The courtesy target the preflight accepted, with the snapshot the claim records. */
export interface ReferralCourtesyCandidate {
    readonly subscriptionId: string;
    /** The courtesy grant live on it now (an S34 extension grows it), or `null` (S9). */
    readonly liveGrantId: string | null;
    /** That grant's months now, `0` when there is none. */
    readonly liveGrantMonths: number;
}

/** Where a pending reward is aimed at, decided under the locks before any provider call. */
export type ReferralRewardTarget =
    | ({ readonly kind: 'COURTESY' } & ReferralCourtesyCandidate)
    | { readonly kind: 'TRIAL'; readonly vertical: string }
    | { readonly kind: 'NONE'; readonly reason: string };

/**
 * Picks the target of an application attempt (spec §7.4 step 3), trying the
 * candidates in order:
 *
 * 1. the first PRINCIPAL the courtesy preflight accepts (a monthly `ACTIVE`
 *    one, or one already paused by a courtesy, S34);
 * 2. the running trial;
 * 3. nothing: the month stays banked. The reason is `AGREEMENT_ONLY` when a
 *    commercial agreement is their only title (HOS-2211), so the mail and the
 *    "Referidos" screen say the same; it wins over the refusal of a PRINCIPAL
 *    the customer paused, which is no title. Else, when the preflight refused
 *    every PRINCIPAL, the first one's refusal (`COURTESY_REFUSED:<reason>`);
 *    else `NO_SUBSCRIPTION`. All are durable and retried on every run: only the
 *    mail text differs.
 *
 * So an annual PRINCIPAL never hides a monthly one in another vertical, and a
 * PRINCIPAL in grace never hides a running trial.
 *
 * @param input.active - Whether the referrer is neither deleted nor banned
 * @param input.courtesy - The first PRINCIPAL the preflight accepted, or `null`
 * @param input.courtesyRefusal - The preflight's refusal of the first PRINCIPAL, when none was accepted
 * @param input.trialVertical - The vertical of the referrer's running trial
 * @param input.agreementOnly - Whether an agreement is the referrer's only title (`isAgreementOnlyReferrer`)
 * @returns The target
 */
export function pickReferralRewardTarget(input: {
    readonly active: boolean;
    readonly courtesy: ReferralCourtesyCandidate | null;
    readonly courtesyRefusal: string | null;
    readonly trialVertical: string | null;
    readonly agreementOnly: boolean;
}): ReferralRewardTarget {
    if (!input.active) return { kind: 'NONE', reason: 'REFERRER_INACTIVE' };
    if (input.courtesy) return { kind: 'COURTESY', ...input.courtesy };
    if (input.trialVertical) return { kind: 'TRIAL', vertical: input.trialVertical };
    if (input.agreementOnly) return { kind: 'NONE', reason: 'AGREEMENT_ONLY' };
    if (input.courtesyRefusal)
        return { kind: 'NONE', reason: `COURTESY_REFUSED:${input.courtesyRefusal}` };
    return { kind: 'NONE', reason: 'NO_SUBSCRIPTION' };
}

/** Bank reasons that a later run may well clear on its own; the banked mail waits for them. */
const TRANSIENT_BANK_REASONS: readonly string[] = ['COURTESY_NOT_APPLIED', 'COURTESY_LOST_RACE'];

/**
 * Whether a bank reason is durable: the referrer's situation, not a hiccup of
 * the attempt. Only a durable bank sends the "banked" mail, so a transient
 * first attempt does not use up the referral's one mail (its dedup key) before
 * the retry that applies the month.
 *
 * @param reason - The bank reason
 * @returns Whether it is durable
 */
export function isDurableBankReason(reason: string): boolean {
    return !TRANSIENT_BANK_REASONS.includes(reason);
}

/** What a stale courtesy claim resolves to. */
export type StaleCourtesyResolution =
    | { readonly action: 'CONFIRM_GRANT' }
    | { readonly action: 'RETRY_SAME_TARGET' }
    | { readonly action: 'STUCK' };

/**
 * Resolves a courtesy claim whose sweep died (or failed) mid-call, from the
 * snapshot the claim recorded. Only a state that proves nothing was applied is
 * retried, and always on the same subscription; anything ambiguous is stuck
 * for an operator, because granting twice is worse than a month settled by
 * hand.
 *
 * - A grant carrying this referral's reason exists: the S9 grant committed.
 * - No live grant at claim time (S9): the S9 write inserts our grant and the
 *   courtesy pause together, so no grant of ours and no open pause proves
 *   nothing was applied. An open pause without our grant may be an S34
 *   extension the call switched to, so it is stuck.
 * - A live grant at claim time (S34): always stuck (security review). The S34
 *   extension carries no key of ours (the grant's reason is somebody else's),
 *   so nothing proves it did not apply; unchanged months only show it has not
 *   applied YET. The snapshot stays in the claim for the operator.
 *
 * @param input.ownGrantFound - A grant with reason `referral:<id>` exists
 * @param input.snapshotGrantId - The live grant recorded in the claim
 * @param input.snapshotGrantMonths - Its months recorded in the claim
 * @param input.snapshotGrantMonthsNow - That grant's months now (`null` if absent)
 * @param input.hasOpenPause - The subscription has an open pause now
 * @returns The resolution
 */
export function resolveStaleCourtesyClaim(input: {
    readonly ownGrantFound: boolean;
    readonly snapshotGrantId: string | null;
    readonly snapshotGrantMonths: number;
    readonly snapshotGrantMonthsNow: number | null;
    readonly hasOpenPause: boolean;
}): StaleCourtesyResolution {
    if (input.ownGrantFound) return { action: 'CONFIRM_GRANT' };
    if (input.snapshotGrantId !== null) return { action: 'STUCK' };
    return input.hasOpenPause ? { action: 'STUCK' } : { action: 'RETRY_SAME_TARGET' };
}

/** What one application attempt ended in, as the confirmation writes it. */
export type ReferralRewardAttemptOutcome =
    | {
          readonly action: 'APPLY_COURTESY';
          /**
           * The courtesy grant that carries the month. The engine always knows
           * it; an operator marking a stuck reward applied (HOS-3105) may not,
           * when MercadoPago paused but no grant row was written: `null`.
           */
          readonly courtesyGrantId: string | null;
          /** When that grant ends (the charge resumes), or `null` when unknown. */
          readonly endsAt: Date | null;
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
