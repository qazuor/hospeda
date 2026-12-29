/**
 * HOS-3434: the agreement-only referrer predicate (HOS-3054 spec §7.2, D33).
 * A pure decision over the four facts; the reads are covered by the db
 * integration test of `ReferralEligibilityReader`.
 */
import { describe, expect, it } from 'vitest';
import {
    type AgreementOnlyReferrerFacts,
    isAgreementOnlyReferrer
} from '../../../../src/services/billing/referral/agreement-only-referrer.js';

const facts = (
    overrides: Partial<AgreementOnlyReferrerFacts> = {}
): AgreementOnlyReferrerFacts => ({
    hasAgreement: true,
    hasPayingSubscription: false,
    hasRunningTrial: false,
    hasCourtesyPausedSubscription: false,
    ...overrides
});

describe('isAgreementOnlyReferrer (HOS-3434, AC-13.10..AC-13.12)', () => {
    it('is true when an agreement is the only title', () => {
        expect(isAgreementOnlyReferrer(facts())).toBe(true);
    });

    it('is false without any agreement', () => {
        expect(isAgreementOnlyReferrer(facts({ hasAgreement: false }))).toBe(false);
    });

    it('is false with another paying subscription (AC-13.12)', () => {
        expect(isAgreementOnlyReferrer(facts({ hasPayingSubscription: true }))).toBe(false);
    });

    it('is false with a running trial (AC-13.12)', () => {
        expect(isAgreementOnlyReferrer(facts({ hasRunningTrial: true }))).toBe(false);
    });

    it('is false when a courtesy pause keeps them (the reward month itself)', () => {
        expect(isAgreementOnlyReferrer(facts({ hasCourtesyPausedSubscription: true }))).toBe(false);
    });

    it('is false when the agreement has ended (no live child)', () => {
        expect(
            isAgreementOnlyReferrer(
                facts({ hasAgreement: false, hasPayingSubscription: false, hasRunningTrial: false })
            )
        ).toBe(false);
    });
});
