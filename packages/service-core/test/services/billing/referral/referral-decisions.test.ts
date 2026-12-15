import { describe, expect, it } from 'vitest';
import {
    decideReferralQualification,
    decideReferralVoid,
    type ReferralDecisionRow
} from '../../../../src/services/billing/referral/referral-decisions';

const paymentId = '0d3c1c1e-5f43-4b57-9a35-6d3c0e8f2a11';
const otherPaymentId = '7a2b9e40-1c55-4f0e-8d6c-2b1f5a9e3c77';
const signedUp: ReferralDecisionRow = { status: 'SIGNED_UP', firstChargePaymentId: null };

describe('decideReferralQualification (HOS-3057 AC-8, AC-10)', () => {
    it('qualifies a SIGNED_UP referral on the first charge', () => {
        // Arrange / Act
        const decision = decideReferralQualification({
            isFirstCharge: true,
            paymentId,
            referral: signedUp,
            hadPriorSubscription: false
        });

        // Assert
        expect(decision).toEqual({ action: 'QUALIFY' });
    });

    it('voids PRIOR_SUBSCRIBER instead when the payer had a paid subscription before', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: true,
                paymentId,
                referral: signedUp,
                hadPriorSubscription: true
            })
        ).toEqual({ action: 'VOID_PRIOR_SUBSCRIBER' });
    });

    it('does nothing for a payer without a referral', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: true,
                paymentId,
                referral: null,
                hadPriorSubscription: false
            })
        ).toEqual({ action: 'NONE', reason: 'NO_REFERRAL' });
    });

    it('does nothing for a charge that is not the first', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: false,
                paymentId,
                referral: signedUp,
                hadPriorSubscription: false
            })
        ).toEqual({ action: 'NONE', reason: 'NOT_FIRST_CHARGE' });
    });

    it('does nothing on a replay of the payment it already recorded', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: true,
                paymentId,
                referral: { status: 'QUALIFYING', firstChargePaymentId: paymentId },
                hadPriorSubscription: false
            })
        ).toEqual({ action: 'NONE', reason: 'ALREADY_RECORDED' });
    });

    it.each([
        'QUALIFYING',
        'QUALIFIED',
        'REWARDED',
        'VOIDED'
    ] as const)('does nothing once the referral is %s', (status) => {
        expect(
            decideReferralQualification({
                isFirstCharge: true,
                paymentId,
                referral: { status, firstChargePaymentId: otherPaymentId },
                hadPriorSubscription: true
            })
        ).toEqual({ action: 'NONE', reason: 'NOT_SIGNED_UP' });
    });
});

describe('decideReferralVoid (HOS-3057 AC-9)', () => {
    it.each(['SIGNED_UP', 'QUALIFYING'] as const)('voids a %s referral', (status) => {
        expect(
            decideReferralVoid({ referral: { status, firstChargePaymentId: paymentId } })
        ).toEqual({ action: 'VOID' });
    });

    it.each([
        'QUALIFIED',
        'REWARDED',
        'VOIDED'
    ] as const)('leaves a %s referral alone: past the hold, or already voided', (status) => {
        expect(
            decideReferralVoid({ referral: { status, firstChargePaymentId: paymentId } })
        ).toEqual({ action: 'NONE', reason: 'NOT_VOIDABLE' });
    });

    it('does nothing when the payment qualified nobody', () => {
        expect(decideReferralVoid({ referral: null })).toEqual({
            action: 'NONE',
            reason: 'NO_REFERRAL'
        });
    });
});
