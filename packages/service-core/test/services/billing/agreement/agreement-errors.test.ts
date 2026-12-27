import { ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import * as errors from '../../../../src/services/billing/agreement/agreement-errors.ts';

describe('agreement refusals', () => {
    it.each([
        ['AGREEMENT_PAUSE_NOT_AVAILABLE', errors.agreementPauseNotAvailable],
        ['AGREEMENT_COURTESY_NOT_AVAILABLE', errors.agreementCourtesyNotAvailable],
        ['AGREEMENT_MANAGED', errors.agreementManaged],
        ['AGREEMENT_ADDONS_NOT_AVAILABLE', errors.agreementAddonsNotAvailable],
        ['AGREEMENT_NOT_CARD', errors.agreementNotCard],
        ['VERTICAL_IN_AGREEMENT', errors.verticalInAgreement],
        ['PERMANENT_GRANT_VERTICAL_IN_AGREEMENT', errors.permanentGrantVerticalInAgreement]
    ] as const)('constructs %s exactly', (reason, factory) => {
        expect(factory()).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason,
            message: reason
        });
        expect(factory().details).toBeUndefined();
    });
    it('exposes only the payer id for a child act and rejects malformed child anchors', () => {
        expect(errors.agreementChildActOnPayer({ payerSubscriptionId: 'payer' })).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: 'payer' }
        });
        expect(() =>
            errors.assertNotAgreementChild({
                paymentMethod: 'AGREEMENT',
                payerSubscriptionId: 'payer'
            })
        ).toThrow('AGREEMENT_CHILD_ACT_ON_PAYER');
        expect(() =>
            errors.assertNotAgreementChild({
                paymentMethod: 'AGREEMENT',
                payerSubscriptionId: null
            })
        ).toThrow('has no payer');
        for (const paymentMethod of ['CARD', 'MANUAL', null]) {
            expect(errors.isAgreementChildRow({ paymentMethod })).toBe(false);
            expect(() =>
                errors.assertNotAgreementChild({ paymentMethod, payerSubscriptionId: null })
            ).not.toThrow();
        }
        expect(errors.isAgreementChildRow({ paymentMethod: 'AGREEMENT' })).toBe(true);
    });
    it('names the vertical blocker by its strongest row and carries every row', () => {
        const grant = {
            kind: 'PERMANENT_GRANT',
            id: 'grant',
            vertical: 'venue',
            status: 'ACTIVE',
            paymentMethod: null
        } as const;
        const subscription = {
            kind: 'SUBSCRIPTION',
            id: 'subscription',
            vertical: 'venue',
            status: 'ACTIVE',
            paymentMethod: 'CARD'
        } as const;

        expect(errors.agreementVerticalBlocked([grant])).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
            details: { blocking: [grant] }
        });
        expect(errors.agreementVerticalBlocked([grant, subscription])).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            details: { blocking: [grant, subscription] }
        });
    });
    it('uses validation semantics only for redundant tourist VIP', () => {
        expect(errors.agreementTouristVipRedundant()).toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'
        });
    });
});
