import { EmailOutboxKeyError } from '@repo/db';
import { describe, expect, it } from 'vitest';
import {
    buildReferralProgressDedupKey,
    REFERRAL_PROGRESS_KINDS,
    REFERRAL_PROGRESS_TEMPLATE
} from '../../../../src/services/billing/referral/referral-progress-notice.js';

describe('HOS-3103 referral progress dedup key', () => {
    it('names the template, the referral and the kind', () => {
        // Arrange
        const input = { referrerUserId: 'user-1', referralId: 'referral-1' } as const;
        // Act
        const key = buildReferralProgressDedupKey({ ...input, kind: 'FIRST_PAYMENT' });
        // Assert
        expect(REFERRAL_PROGRESS_TEMPLATE).toBe('referral.progress');
        expect(key).toBe(
            'user-1|referral.progress|event:referral-progress:referral-1:FIRST_PAYMENT'
        );
    });

    it('is unique per (referral, kind) and stable for one pair', () => {
        // Arrange
        const input = { referrerUserId: 'user-1', referralId: 'referral-1' } as const;
        // Act
        const keys = REFERRAL_PROGRESS_KINDS.map((kind) =>
            buildReferralProgressDedupKey({ ...input, kind })
        );
        const otherReferral = buildReferralProgressDedupKey({
            ...input,
            referralId: 'referral-2',
            kind: 'SIGNED_UP'
        });
        // Assert
        expect(new Set(keys).size).toBe(REFERRAL_PROGRESS_KINDS.length);
        expect(keys).not.toContain(otherReferral);
        expect(buildReferralProgressDedupKey({ ...input, kind: 'SIGNED_UP' })).toBe(keys[0]);
    });

    it('refuses an empty referral id', () => {
        expect(() =>
            buildReferralProgressDedupKey({
                referrerUserId: 'user-1',
                referralId: ' ',
                kind: 'CAP_REACHED'
            })
        ).toThrow(EmailOutboxKeyError);
    });
});
