import { describe, expect, it } from 'vitest';
import {
    classifyCourtesyResult,
    classifyTrialResult,
    decideReferralHold,
    decideReferralReward,
    pickReferralRewardTarget,
    REFERRAL_TRIAL_DAYS_PER_MONTH,
    type ReferrerRewardFacts
} from '../../../../src/services/billing/referral/referral-reward-decisions';
import type { TemporaryCourtesyRefusalReason } from '../../../../src/services/billing/subscription/grant-temporary-courtesy.service';

const DAY_MS = 86_400_000;
const firstChargeAt = new Date('2026-10-01T12:00:00.000Z');
const paying: ReferrerRewardFacts = {
    active: true,
    hasPayingSubscription: true,
    hasRunningTrial: false
};

describe('decideReferralHold (HOS-3060 D4)', () => {
    it('waits one millisecond before first_charge_at + hold_days', () => {
        // Arrange
        const now = new Date(firstChargeAt.getTime() + 30 * DAY_MS - 1);

        // Act
        const decision = decideReferralHold({
            firstChargeAt,
            holdDays: 30,
            hasSecondCharge: false,
            now
        });

        // Assert
        expect(decision).toEqual({ action: 'WAIT' });
    });

    it('qualifies exactly at first_charge_at + hold_days', () => {
        expect(
            decideReferralHold({
                firstChargeAt,
                holdDays: 30,
                hasSecondCharge: false,
                now: new Date(firstChargeAt.getTime() + 30 * DAY_MS)
            })
        ).toEqual({ action: 'QUALIFY', via: 'HOLD_ELAPSED' });
    });

    it('qualifies on a second credited charge before the hold elapses', () => {
        expect(
            decideReferralHold({
                firstChargeAt,
                holdDays: 30,
                hasSecondCharge: true,
                now: new Date(firstChargeAt.getTime() + DAY_MS)
            })
        ).toEqual({ action: 'QUALIFY', via: 'SECOND_CHARGE' });
    });

    it('reads hold_days instead of a fixed thirty', () => {
        expect(
            decideReferralHold({
                firstChargeAt,
                holdDays: 2,
                hasSecondCharge: false,
                now: new Date(firstChargeAt.getTime() + 2 * DAY_MS)
            })
        ).toEqual({ action: 'QUALIFY', via: 'HOLD_ELAPSED' });
    });

    it('flags a QUALIFYING row with no first charge', () => {
        expect(
            decideReferralHold({
                firstChargeAt: null,
                holdDays: 30,
                hasSecondCharge: true,
                now: firstChargeAt
            })
        ).toEqual({ action: 'MISSING_FIRST_CHARGE' });
    });
});

describe('decideReferralReward (HOS-3060 D2, D4 cap)', () => {
    const base = { rewardMonths: 1, annualCapMonths: 6 } as const;

    it('rewards the sixth month (5 already in the window)', () => {
        expect(decideReferralReward({ ...base, referrer: paying, monthsInWindow: 5 })).toEqual({
            action: 'REWARD'
        });
    });

    it('records the seventh month OVER_CAP (6 already in the window, AC-14)', () => {
        expect(decideReferralReward({ ...base, referrer: paying, monthsInWindow: 6 })).toEqual({
            action: 'OVER_CAP'
        });
    });

    it('never splits a multi-month reward across the cap', () => {
        expect(
            decideReferralReward({
                rewardMonths: 2,
                annualCapMonths: 6,
                referrer: paying,
                monthsInWindow: 5
            })
        ).toEqual({ action: 'OVER_CAP' });
    });

    it.each([
        [{ active: true, hasPayingSubscription: true, hasRunningTrial: false }, 'REWARD'],
        [{ active: true, hasPayingSubscription: false, hasRunningTrial: true }, 'REWARD'],
        [{ active: true, hasPayingSubscription: true, hasRunningTrial: true }, 'REWARD'],
        [{ active: true, hasPayingSubscription: false, hasRunningTrial: false }, 'HOLD_INELIGIBLE'],
        [{ active: false, hasPayingSubscription: true, hasRunningTrial: false }, 'HOLD_INELIGIBLE'],
        [{ active: false, hasPayingSubscription: false, hasRunningTrial: true }, 'HOLD_INELIGIBLE']
    ] as const)('eligibility %o → %s', (referrer, action) => {
        expect(decideReferralReward({ ...base, referrer, monthsInWindow: 0 }).action).toBe(action);
    });

    it('names why an ineligible referrer is held', () => {
        expect(
            decideReferralReward({
                ...base,
                referrer: { active: false, hasPayingSubscription: true, hasRunningTrial: true },
                monthsInWindow: 0
            })
        ).toEqual({ action: 'HOLD_INELIGIBLE', reason: 'REFERRER_INACTIVE' });
        expect(
            decideReferralReward({
                ...base,
                referrer: { active: true, hasPayingSubscription: false, hasRunningTrial: false },
                monthsInWindow: 0
            })
        ).toEqual({ action: 'HOLD_INELIGIBLE', reason: 'REFERRER_NOT_ELIGIBLE' });
    });

    it('checks eligibility before the cap, so an ineligible referrer records nothing', () => {
        expect(
            decideReferralReward({
                ...base,
                referrer: { active: true, hasPayingSubscription: false, hasRunningTrial: false },
                monthsInWindow: 6
            }).action
        ).toBe('HOLD_INELIGIBLE');
    });
});

describe('pickReferralRewardTarget (spec §7.4 step 3)', () => {
    const subscriptionId = 'b9f4f1f2-6a55-4c1f-8b0e-1d7e2a4c9f00';

    it('aims at the courtesy when the referrer has a PRINCIPAL, even with a trial', () => {
        expect(
            pickReferralRewardTarget({
                active: true,
                courtesySubscriptionId: subscriptionId,
                trialVertical: 'venue'
            })
        ).toEqual({ kind: 'COURTESY', subscriptionId });
    });

    it('extends the trial of a trial-only referrer', () => {
        expect(
            pickReferralRewardTarget({
                active: true,
                courtesySubscriptionId: null,
                trialVertical: 'venue'
            })
        ).toEqual({ kind: 'TRIAL', vertical: 'venue' });
    });

    it('banks for a referrer with neither', () => {
        expect(
            pickReferralRewardTarget({
                active: true,
                courtesySubscriptionId: null,
                trialVertical: null
            })
        ).toEqual({ kind: 'NONE', reason: 'NO_SUBSCRIPTION' });
    });

    it('banks for a deleted or banned referrer without aiming anywhere', () => {
        expect(
            pickReferralRewardTarget({
                active: false,
                courtesySubscriptionId: subscriptionId,
                trialVertical: 'venue'
            })
        ).toEqual({ kind: 'NONE', reason: 'REFERRER_INACTIVE' });
    });
});

describe('classifyCourtesyResult (D1, AC-13, AC-15)', () => {
    const endsAt = new Date('2026-11-14T12:00:00.000Z');

    it.each(['GRANTED', 'EXTENDED'] as const)('applies on %s', (outcome) => {
        expect(
            classifyCourtesyResult({ outcome, courtesyGrantId: 'g', pauseId: 'p', endsAt })
        ).toEqual({ action: 'APPLY_COURTESY', courtesyGrantId: 'g', endsAt });
    });

    it.each([
        'NOT_PRINCIPAL',
        'NOT_MONTHLY',
        'MONTHS_INVALID',
        'SUBSCRIPTION_PAUSED',
        'NOT_ELIGIBLE',
        'LIVE_GRANT_ANCHOR',
        'NO_PROVIDER_LINK'
    ] satisfies TemporaryCourtesyRefusalReason[])('banks the refusal %s with its reason', (reason) => {
        expect(classifyCourtesyResult({ outcome: 'REFUSED', reason })).toEqual({
            action: 'BANK',
            reason: `COURTESY_REFUSED:${reason}`
        });
    });

    it('banks NOT_APPLIED (the provider did not pause)', () => {
        expect(classifyCourtesyResult({ outcome: 'NOT_APPLIED' })).toEqual({
            action: 'BANK',
            reason: 'COURTESY_NOT_APPLIED'
        });
    });

    it('banks LOST_RACE so the next run retries it', () => {
        expect(classifyCourtesyResult({ outcome: 'LOST_RACE' })).toEqual({
            action: 'BANK',
            reason: 'COURTESY_LOST_RACE'
        });
    });
});

describe('classifyTrialResult (D2)', () => {
    it('applies an accepted extension of thirty days per month', () => {
        expect(
            classifyTrialResult({
                response: { outcome: 'ACCEPTED' },
                days: REFERRAL_TRIAL_DAYS_PER_MONTH
            })
        ).toEqual({ action: 'APPLY_TRIAL', days: 30 });
    });

    it.each([
        'NO_TRIAL',
        'TRIAL_ENDED',
        'CEILING_REACHED',
        'REDEMPTION_KEY_CONFLICT'
    ])('banks the rejection %s', (reason) => {
        expect(
            classifyTrialResult({ response: { outcome: 'REJECTED', reason }, days: 30 })
        ).toEqual({ action: 'BANK', reason: `TRIAL_REJECTED:${reason}` });
    });
});
