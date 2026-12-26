import { describe, expect, it } from 'vitest';
import {
    decideReferralQualification,
    decideReferralVoid,
    type ReferralDecisionRow
} from '../../../../src/services/billing/referral/referral-decisions';

const paymentId = '0d3c1c1e-5f43-4b57-9a35-6d3c0e8f2a11';
const otherPaymentId = '7a2b9e40-1c55-4f0e-8d6c-2b1f5a9e3c77';
const charge = { source: 'PAYMENT', id: paymentId } as const;
const otherCharge = { source: 'PAYMENT', id: otherPaymentId } as const;
const signedUp: ReferralDecisionRow = { status: 'SIGNED_UP', firstCharge: null };

describe('decideReferralQualification (HOS-3057 AC-8, AC-10)', () => {
    it('qualifies a SIGNED_UP referral on the first charge', () => {
        // Arrange / Act
        const decision = decideReferralQualification({
            isFirstCharge: true,
            charge,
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
                charge,
                referral: signedUp,
                hadPriorSubscription: true
            })
        ).toEqual({ action: 'VOID_PRIOR_SUBSCRIBER' });
    });

    it('does nothing for a payer without a referral', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: true,
                charge,
                referral: null,
                hadPriorSubscription: false
            })
        ).toEqual({ action: 'NONE', reason: 'NO_REFERRAL' });
    });

    it('does nothing for a charge that is not the first', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: false,
                charge,
                referral: signedUp,
                hadPriorSubscription: false
            })
        ).toEqual({ action: 'NONE', reason: 'NOT_FIRST_CHARGE' });
    });

    it('does nothing on a replay of the payment it already recorded', () => {
        expect(
            decideReferralQualification({
                isFirstCharge: true,
                charge,
                referral: { status: 'QUALIFYING', firstCharge: charge },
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
                charge,
                referral: { status, firstCharge: otherCharge },
                hadPriorSubscription: true
            })
        ).toEqual({ action: 'NONE', reason: 'NOT_SIGNED_UP' });
    });
});

describe('decideReferralVoid (HOS-3057 AC-9, spec D4)', () => {
    const firstChargeAt = new Date('2026-10-01T03:00:00.000Z');
    const holdDays = 30;
    const holdEndsAt = new Date(firstChargeAt.getTime() + holdDays * 86_400_000);
    const beforeHold = new Date(holdEndsAt.getTime() - 1);
    const base = { firstChargeAt, holdDays, eventAt: beforeHold, hasSecondCharge: false };

    it.each([
        'SIGNED_UP',
        'QUALIFYING'
    ] as const)('voids a %s referral before the hold', (status) => {
        expect(decideReferralVoid({ ...base, referral: { status, firstCharge: charge } })).toEqual({
            action: 'VOID'
        });
    });

    it.each([
        'QUALIFIED',
        'REWARDED',
        'VOIDED'
    ] as const)('leaves a %s referral alone: past the hold, or already voided', (status) => {
        expect(decideReferralVoid({ ...base, referral: { status, firstCharge: charge } })).toEqual({
            action: 'NONE',
            reason: 'NOT_VOIDABLE'
        });
    });

    it('does nothing when the payment qualified nobody', () => {
        expect(decideReferralVoid({ ...base, referral: null })).toEqual({
            action: 'NONE',
            reason: 'NO_REFERRAL'
        });
    });

    it('treats the hold as met at exactly first_charge_at + hold_days, even while QUALIFYING', () => {
        expect(
            decideReferralVoid({
                ...base,
                eventAt: holdEndsAt,
                referral: { status: 'QUALIFYING', firstCharge: charge }
            })
        ).toEqual({ action: 'NONE', reason: 'HOLD_ALREADY_MET' });
    });

    it('treats the hold as met by a second credited charge, even before the time', () => {
        expect(
            decideReferralVoid({
                ...base,
                hasSecondCharge: true,
                referral: { status: 'QUALIFYING', firstCharge: charge }
            })
        ).toEqual({ action: 'NONE', reason: 'HOLD_ALREADY_MET' });
    });
});

describe('first charge of a MANUAL agreement (HOS-3432, D33)', () => {
    const manual = { source: 'MANUAL_PAYMENT', id: paymentId } as const;
    const decide = (
        input: Partial<Parameters<typeof decideReferralQualification>[0]> & {
            readonly referral: ReferralDecisionRow | null;
        }
    ) =>
        decideReferralQualification({
            isFirstCharge: true,
            charge: manual,
            hadPriorSubscription: false,
            ...input
        });

    it('decides exactly as a card charge does', () => {
        expect(decide({ referral: signedUp })).toEqual({ action: 'QUALIFY' });
        expect(decide({ referral: signedUp, hadPriorSubscription: true })).toEqual({
            action: 'VOID_PRIOR_SUBSCRIBER'
        });
        expect(decide({ referral: signedUp, isFirstCharge: false })).toEqual({
            action: 'NONE',
            reason: 'NOT_FIRST_CHARGE'
        });
        expect(decide({ referral: { status: 'QUALIFYING', firstCharge: manual } })).toEqual({
            action: 'NONE',
            reason: 'ALREADY_RECORDED'
        });
    });

    it('never takes the same id of the other source for a replay', () => {
        const recorded = (firstCharge: ReferralDecisionRow['firstCharge']) => ({
            status: 'QUALIFYING' as const,
            firstCharge
        });
        const notReplayed = { action: 'NONE', reason: 'NOT_SIGNED_UP' };
        expect(decide({ referral: recorded(charge) })).toEqual(notReplayed);
        expect(decide({ charge, referral: recorded(manual) })).toEqual(notReplayed);
    });

    it('voids before the hold and never after it', () => {
        const firstChargeAt = new Date('2026-10-01T03:00:00.000Z');
        const voidAt = (eventAt: Date) =>
            decideReferralVoid({
                referral: { status: 'QUALIFYING', firstCharge: manual },
                firstChargeAt,
                holdDays: 30,
                eventAt,
                hasSecondCharge: false
            });
        expect(voidAt(firstChargeAt)).toEqual({ action: 'VOID' });
        expect(voidAt(new Date(firstChargeAt.getTime() + 30 * 86_400_000))).toEqual({
            action: 'NONE',
            reason: 'HOLD_ALREADY_MET'
        });
    });
});
