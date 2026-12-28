/**
 * The "agreement-only" referrer predicate (HOS-3434, HOS-3054 spec §7.2, D33).
 *
 * A customer whose ONLY title is a commercial agreement must not bring new
 * referrals, and the reward that a referral created before the agreement earned
 * waits. This file holds the single predicate; every surface reads the facts
 * and asks it, so the rule lives in one place and can never drift.
 *
 * Agreement-only means the referrer HAS a live agreement child and NOTHING else
 * that would make them an ordinary paying customer: no other paying
 * subscription, no running trial and no subscription paused by a courtesy (the
 * reward month itself, which is a temporary state, not an agreement).
 */
export interface AgreementOnlyReferrerFacts {
    /** Has a live AGREEMENT child (a `payment_method = 'AGREEMENT'` row in a live status). */
    readonly hasAgreement: boolean;
    /** Has a paying title that is NOT an agreement child. */
    readonly hasPayingSubscription: boolean;
    /** Has a running trial. */
    readonly hasRunningTrial: boolean;
    /** Has a `PRINCIPAL` paused by an open courtesy. */
    readonly hasCourtesyPausedSubscription: boolean;
}

/**
 * Whether the referrer's only title is an agreement (AC-13.10 through AC-13.12).
 *
 * @param facts - The four facts from `ReferralEligibilityReader` plus the
 *   courtesy-pause fact
 * @returns `true` only when an agreement is the sole title and nothing else
 *   keeps them eligible
 */
export function isAgreementOnlyReferrer(facts: AgreementOnlyReferrerFacts): boolean {
    return (
        facts.hasAgreement &&
        !facts.hasPayingSubscription &&
        !facts.hasRunningTrial &&
        !facts.hasCourtesyPausedSubscription
    );
}
