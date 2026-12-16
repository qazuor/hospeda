import { describe, expect, it } from 'vitest';
import type { ReferralRewardClaim } from '../../../../src/services/billing/referral/referral-reward-claim';
import {
    decideStuckRewardRetry,
    parseStuckReferralClaim,
    planStuckRewardApplied
} from '../../../../src/services/billing/referral/referral-stuck-decisions';

const SUB = '11111111-1111-4111-8111-111111111111';
const GRANT = '22222222-2222-4222-8222-222222222222';
const S9: ReferralRewardClaim = {
    kind: 'COURTESY',
    subscriptionId: SUB,
    liveGrantId: null,
    liveGrantMonths: 0,
    nonce: 'n1'
};
const S34: ReferralRewardClaim = { ...S9, liveGrantId: GRANT, liveGrantMonths: 2 };
const TRIAL: ReferralRewardClaim = { kind: 'TRIAL', vertical: 'accommodation', nonce: 'n2' };
const proof = { ownGrantFound: false, hasOpenPause: false, grantCreatedSinceReward: false };

describe('HOS-3105 parseStuckReferralClaim', () => {
    it('reads the courtesy claim body the engine stuck', () => {
        // Arrange
        const marker = `STUCK_IN_FLIGHT:COURTESY:${SUB}:${GRANT}:2:n1`;
        // Act
        const parsed = parseStuckReferralClaim(marker);
        // Assert
        expect(parsed).toEqual({ stuck: true, claim: S34 });
    });

    it('reads a trial body and flags an unreadable body as stuck with no claim', () => {
        expect(parseStuckReferralClaim('STUCK_IN_FLIGHT:TRIAL:accommodation:n2')).toEqual({
            stuck: true,
            claim: TRIAL
        });
        expect(parseStuckReferralClaim('STUCK_IN_FLIGHT:garbage')).toEqual({
            stuck: true,
            claim: null
        });
    });

    it('is not stuck for a live claim, a bank reason or nothing', () => {
        for (const marker of [`IN_FLIGHT:COURTESY:${SUB}:none:0:n1`, 'COURTESY_LOST_RACE', null])
            expect(parseStuckReferralClaim(marker)).toEqual({ stuck: false, claim: null });
    });
});

describe('HOS-3105 decideStuckRewardRetry', () => {
    it('retries an S9 claim when nothing proves an effect', () => {
        expect(decideStuckRewardRetry({ claim: S9, ...proof })).toEqual({ action: 'RETRY' });
    });

    it.each([
        ['our grant exists (the S9 committed)', { ownGrantFound: true }],
        ['the subscription has an open pause', { hasOpenPause: true }],
        [
            'a grant appeared since the reward (a switched S34 extension)',
            { grantCreatedSinceReward: true }
        ]
    ])('refuses an S9 claim when %s', (_label, change) => {
        expect(decideStuckRewardRetry({ claim: S9, ...proof, ...change })).toEqual({
            action: 'REFUSE',
            reason: 'REFERRAL_REWARD_RETRY_UNSAFE'
        });
    });

    it('always refuses an S34 extension claim, even with a clean state', () => {
        expect(decideStuckRewardRetry({ claim: S34, ...proof })).toEqual({
            action: 'REFUSE',
            reason: 'REFERRAL_REWARD_RETRY_UNSAFE'
        });
    });

    it('refuses a trial claim and an unreadable claim with distinct reasons', () => {
        expect(decideStuckRewardRetry({ claim: TRIAL, ...proof })).toEqual({
            action: 'REFUSE',
            reason: 'REFERRAL_REWARD_RETRY_UNSAFE'
        });
        expect(decideStuckRewardRetry({ claim: null, ...proof })).toEqual({
            action: 'REFUSE',
            reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE'
        });
    });
});

describe('HOS-3105 planStuckRewardApplied', () => {
    const endsAt = new Date('2027-02-01T03:00:00.000Z');
    const own = { id: '33333333-3333-4333-8333-333333333333', endsAt };
    const snapshot = { id: GRANT, endsAt: new Date('2027-03-01T03:00:00.000Z') };

    it('links our own grant first', () => {
        expect(
            planStuckRewardApplied({
                claim: S34,
                months: 1,
                ownGrant: own,
                snapshotGrant: snapshot
            })
        ).toEqual({
            action: 'APPLY',
            attempt: { action: 'APPLY_COURTESY', courtesyGrantId: own.id, endsAt },
            trialVertical: null
        });
    });

    it('links the extended grant the claim saw when there is no grant of ours', () => {
        expect(
            planStuckRewardApplied({
                claim: S34,
                months: 1,
                ownGrant: null,
                snapshotGrant: snapshot
            })
        ).toEqual({
            action: 'APPLY',
            attempt: {
                action: 'APPLY_COURTESY',
                courtesyGrantId: GRANT,
                endsAt: snapshot.endsAt
            },
            trialVertical: null
        });
    });

    it('applies a courtesy with no link when no grant row exists', () => {
        expect(
            planStuckRewardApplied({ claim: S9, months: 1, ownGrant: null, snapshotGrant: null })
        ).toEqual({
            action: 'APPLY',
            attempt: { action: 'APPLY_COURTESY', courtesyGrantId: null, endsAt: null },
            trialVertical: null
        });
    });

    it('applies a trial extension of the reward months on the recorded vertical', () => {
        expect(
            planStuckRewardApplied({ claim: TRIAL, months: 2, ownGrant: null, snapshotGrant: null })
        ).toEqual({
            action: 'APPLY',
            attempt: { action: 'APPLY_TRIAL', days: 60 },
            trialVertical: 'accommodation'
        });
    });

    it('refuses an unreadable claim', () => {
        expect(
            planStuckRewardApplied({ claim: null, months: 1, ownGrant: own, snapshotGrant: null })
        ).toEqual({ action: 'REFUSE', reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE' });
    });
});
