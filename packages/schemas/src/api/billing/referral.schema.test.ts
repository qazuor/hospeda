import { describe, expect, it } from 'vitest';
import {
    REFERRAL_REWARD_KIND_VALUES,
    REFERRAL_REWARD_STATUS_VALUES,
    REFERRAL_STATUS_VALUES,
    REFERRAL_VOID_REASON_VALUES,
    ReferralCodeValueSchema,
    ReferralProgramSchema,
    ReferralProgramValuesSchema,
    ReferralRewardSchema,
    ReferralSchema
} from './referral.schema';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const ROW_ID = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-15T12:00:00Z');

const programValues = {
    rewardMonths: 1,
    holdDays: 30,
    annualCapMonths: 6,
    cookieDays: 30,
    enabled: true,
    // HOS-3104: the program's referee discount code (null = none).
    refereePromoCodeId: null
};

describe('HOS-3055 referral vocabularies', () => {
    it('keeps the closed value lists of spec §8', () => {
        // Arrange / Act / Assert
        expect(REFERRAL_STATUS_VALUES).toEqual([
            'SIGNED_UP',
            'QUALIFYING',
            'QUALIFIED',
            'REWARDED',
            'VOIDED'
        ]);
        expect(REFERRAL_VOID_REASON_VALUES).toEqual([
            'SELF',
            'PRIOR_SUBSCRIBER',
            'REFUNDED',
            'CHARGEBACK',
            'ADMIN'
        ]);
        expect(REFERRAL_REWARD_KIND_VALUES).toEqual([
            'COURTESY_MONTH',
            'TRIAL_EXTENSION',
            'BANKED_MONTH'
        ]);
        expect(REFERRAL_REWARD_STATUS_VALUES).toEqual([
            'PENDING_APPLICATION',
            'APPLIED',
            'VOIDED',
            'OVER_CAP'
        ]);
    });
});

describe('ReferralCodeValueSchema', () => {
    it('normalises a hand-typed code to uppercase', () => {
        // Arrange
        const input = '  ab3k9x2q ';

        // Act
        const result = ReferralCodeValueSchema.safeParse(input);

        // Assert
        expect(result).toEqual({ success: true, data: 'AB3K9X2Q' });
    });

    it.each([
        ['empty', ''],
        ['longer than 16', 'A'.repeat(17)],
        ['punctuation', 'AB-CD'],
        ['whitespace inside', 'AB CD']
    ])('rejects a code that is %s', (_label, input) => {
        // Act
        const result = ReferralCodeValueSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('ReferralProgramValuesSchema', () => {
    it('accepts the D4 values and a zero-day hold', () => {
        // Act / Assert
        expect(ReferralProgramValuesSchema.safeParse(programValues).success).toBe(true);
        expect(
            ReferralProgramValuesSchema.safeParse({ ...programValues, holdDays: 0 }).success
        ).toBe(true);
    });

    it.each([
        ['rewardMonths', 0],
        ['annualCapMonths', 0],
        ['cookieDays', 0],
        ['holdDays', -1],
        ['rewardMonths', 1.5]
    ])('rejects %s = %s', (field, value) => {
        // Act
        const result = ReferralProgramValuesSchema.safeParse({ ...programValues, [field]: value });

        // Assert
        expect(result.success).toBe(false);
    });

    it.each([
        ['rewardMonths', 13],
        ['holdDays', 366],
        ['annualCapMonths', 121],
        ['cookieDays', 366],
        ['holdDays', 2_147_483_648]
    ])('rejects %s = %s above its upper bound', (field, value) => {
        // Act
        const result = ReferralProgramValuesSchema.safeParse({ ...programValues, [field]: value });

        // Assert
        expect(result.success).toBe(false);
    });

    it('accepts every value at its upper bound', () => {
        // Act
        const result = ReferralProgramValuesSchema.safeParse({
            rewardMonths: 12,
            holdDays: 365,
            annualCapMonths: 120,
            cookieDays: 365,
            enabled: true,
            refereePromoCodeId: ROW_ID
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects an annual cap below the reward months and accepts an equal one', () => {
        // Act
        const below = ReferralProgramValuesSchema.safeParse({
            ...programValues,
            rewardMonths: 4,
            annualCapMonths: 3
        });
        const equal = ReferralProgramValuesSchema.safeParse({
            ...programValues,
            rewardMonths: 3,
            annualCapMonths: 3
        });

        // Assert
        expect(below.success).toBe(false);
        expect(equal.success).toBe(true);
    });

    it('HOS-3104 requires refereePromoCodeId and accepts only a uuid or null', () => {
        // Act
        const { refereePromoCodeId: _omitted, ...withoutPointer } = programValues;
        const missing = ReferralProgramValuesSchema.safeParse(withoutPointer);
        const notUuid = ReferralProgramValuesSchema.safeParse({
            ...programValues,
            refereePromoCodeId: 'REFERIDO-50'
        });

        // Assert
        expect(missing.success).toBe(false);
        expect(notUuid.success).toBe(false);
    });

    it('rejects an unknown field', () => {
        // Act
        const result = ReferralProgramValuesSchema.safeParse({ ...programValues, extra: 1 });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('ReferralProgramSchema', () => {
    it('accepts only the singleton id', () => {
        // Arrange
        const row = { ...programValues, id: 1, updatedAt: NOW, updatedBy: null };

        // Act / Assert
        expect(ReferralProgramSchema.safeParse(row).success).toBe(true);
        expect(ReferralProgramSchema.safeParse({ ...row, id: 2 }).success).toBe(false);
    });
});

describe('ReferralSchema', () => {
    const referral = {
        id: ROW_ID,
        referrerUserId: USER_A,
        refereeUserId: USER_B,
        code: 'AB3K9X2Q',
        status: 'SIGNED_UP',
        firstChargePaymentId: null,
        firstChargeAt: null,
        qualifiedAt: null,
        rewardedAt: null,
        voidedAt: null,
        voidedReason: null,
        voidedBy: null,
        createdAt: NOW,
        updatedAt: NOW
    };

    it('accepts a signed-up referral', () => {
        // Act / Assert
        expect(ReferralSchema.safeParse(referral).success).toBe(true);
    });

    it('carries the first installment of a manual agreement, null when there is none', () => {
        // Act / Assert
        expect(ReferralSchema.parse(referral).firstChargeManualPaymentId).toBeNull();
        expect(
            ReferralSchema.parse({ ...referral, firstChargeManualPaymentId: ROW_ID })
                .firstChargeManualPaymentId
        ).toBe(ROW_ID);
        expect(
            ReferralSchema.safeParse({ ...referral, firstChargeManualPaymentId: 'x' }).success
        ).toBe(false);
    });

    it('rejects an unknown status and an unknown void reason', () => {
        // Act / Assert
        expect(ReferralSchema.safeParse({ ...referral, status: 'PAID' }).success).toBe(false);
        expect(
            ReferralSchema.safeParse({
                ...referral,
                status: 'VOIDED',
                voidedAt: NOW,
                voidedReason: 'FRAUD'
            }).success
        ).toBe(false);
    });
});

describe('ReferralRewardSchema', () => {
    const reward = {
        id: ROW_ID,
        referralId: USER_B,
        referrerUserId: USER_A,
        kind: 'BANKED_MONTH',
        status: 'PENDING_APPLICATION',
        months: 1,
        courtesyGrantId: null,
        trialId: null,
        lastAttemptAt: NOW,
        lastRefusalReason: 'NOT_MONTHLY',
        appliedAt: null,
        voidedAt: null,
        voidedBy: null,
        createdAt: NOW,
        updatedAt: NOW
    };

    it('accepts a banked month', () => {
        // Act / Assert
        expect(ReferralRewardSchema.safeParse(reward).success).toBe(true);
    });

    it('rejects zero months and an unknown kind', () => {
        // Act / Assert
        expect(ReferralRewardSchema.safeParse({ ...reward, months: 0 }).success).toBe(false);
        expect(ReferralRewardSchema.safeParse({ ...reward, kind: 'CASH' }).success).toBe(false);
    });
});
