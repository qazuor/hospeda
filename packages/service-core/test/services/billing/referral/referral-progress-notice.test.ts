import { EmailOutboxKeyError } from '@repo/db';
import { describe, expect, it } from 'vitest';
import {
    buildReferralProgressDedupKey,
    REFERRAL_PROGRESS_KINDS,
    REFERRAL_PROGRESS_TEMPLATE,
    toPlainBankReason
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

describe('HOS-3103 plain-words bank reason', () => {
    it.each([
        ['COURTESY_REFUSED:NOT_MONTHLY', 'ANNUAL_PLAN'],
        ['COURTESY_REFUSED:SUBSCRIPTION_PAUSED', 'SUBSCRIPTION_PAUSED'],
        ['COURTESY_REFUSED:LIVE_GRANT_ANCHOR', 'PERMANENT_GRANT'],
        ['COURTESY_REFUSED:NO_PROVIDER_LINK', 'MANUAL_PAYMENT'],
        ['COURTESY_REFUSED:NOT_ELIGIBLE', 'OTHER'],
        ['COURTESY_REFUSED:NOT_PRINCIPAL', 'OTHER'],
        ['NO_SUBSCRIPTION', 'NO_SUBSCRIPTION'],
        ['AGREEMENT_ONLY', 'AGREEMENT_ONLY'],
        ['TRIAL_REJECTED:CEILING_REACHED', 'TRIAL_NOT_EXTENDABLE'],
        ['REFERRER_INACTIVE', 'OTHER'],
        ['SOMETHING_NEW', 'OTHER']
    ])('maps %s to %s', (reason, expected) => {
        expect(toPlainBankReason(reason)).toBe(expected);
    });
});
