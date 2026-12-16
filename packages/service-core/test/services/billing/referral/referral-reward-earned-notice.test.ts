import { EmailOutboxKeyError } from '@repo/db';
import { describe, expect, it } from 'vitest';
import {
    buildReferralRewardEarnedDedupKey,
    REFERRAL_REWARD_EARNED_TEMPLATE
} from '../../../../src/services/billing/referral/referral-reward-earned-notice.js';

describe('HOS-3061 referral reward earned dedup key', () => {
    it('names the template and the referral', () => {
        // Arrange
        // Act
        const key = buildReferralRewardEarnedDedupKey({
            referrerUserId: 'user-1',
            referralId: 'referral-1'
        });
        // Assert
        expect(REFERRAL_REWARD_EARNED_TEMPLATE).toBe('referral.reward-earned');
        expect(key).toBe('user-1|referral.reward-earned|event:referral-reward:referral-1');
    });

    it('is stable for one referral and distinct across referrals', () => {
        const input = { referrerUserId: 'user-1', referralId: 'referral-1' };
        expect(buildReferralRewardEarnedDedupKey(input)).toBe(
            buildReferralRewardEarnedDedupKey(input)
        );
        expect(buildReferralRewardEarnedDedupKey({ ...input, referralId: 'referral-2' })).not.toBe(
            buildReferralRewardEarnedDedupKey(input)
        );
    });

    it('refuses an empty referral id', () => {
        expect(() =>
            buildReferralRewardEarnedDedupKey({ referrerUserId: 'user-1', referralId: ' ' })
        ).toThrow(EmailOutboxKeyError);
    });
});
