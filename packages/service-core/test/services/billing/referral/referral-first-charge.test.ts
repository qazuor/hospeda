import { describe, expect, it } from 'vitest';
import {
    isSameReferralFirstCharge,
    readReferralFirstCharge,
    toReferralFirstChargeColumns
} from '../../../../src/services/billing/referral/referral-first-charge';

const ID = '0d3c1c1e-5f43-4b57-9a35-6d3c0e8f2a11';
const OTHER_ID = '7a2b9e40-1c55-4f0e-8d6c-2b1f5a9e3c77';
const card = { source: 'PAYMENT', id: ID } as const;
const manual = { source: 'MANUAL_PAYMENT', id: ID } as const;

describe('referral first charge and its two columns (HOS-3432, D33)', () => {
    it.each([
        ['a card charge', card, { firstChargePaymentId: ID, firstChargeManualPaymentId: null }],
        ['a manual charge', manual, { firstChargePaymentId: null, firstChargeManualPaymentId: ID }],
        ['no charge', null, { firstChargePaymentId: null, firstChargeManualPaymentId: null }]
    ])('maps %s to its columns and back', (_name, firstCharge, columns) => {
        expect(toReferralFirstChargeColumns(firstCharge)).toEqual(columns);
        expect(readReferralFirstCharge(columns)).toEqual(firstCharge);
    });

    it('refuses a row with both columns set', () => {
        expect(() =>
            readReferralFirstCharge({
                firstChargePaymentId: ID,
                firstChargeManualPaymentId: OTHER_ID
            })
        ).toThrowError(expect.objectContaining({ reason: 'REFERRAL_FIRST_CHARGE_AMBIGUOUS' }));
    });

    it('matches a charge by source and id', () => {
        const same = (recorded: typeof card | typeof manual | null, charge = card) =>
            isSameReferralFirstCharge({ recorded, charge });
        expect(same(card)).toBe(true);
        expect(same(manual)).toBe(false);
        expect(same(card, { ...card, id: OTHER_ID } as unknown as typeof card)).toBe(false);
        expect(same(null)).toBe(false);
    });
});
