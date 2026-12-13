import { describe, expect, it } from 'vitest';
import { describeReceiptRefund } from '../../../src/lib/account/receipt-refund';

const AT = '2026-12-13T21:44:00.000Z';

describe('describeReceiptRefund', () => {
    it('describes a full refund with its amount and date', () => {
        expect(
            describeReceiptRefund({
                receipt: {
                    amountMinor: 1800000,
                    refund: { refundedAmountMinor: 1800000, refundedAt: AT }
                }
            })
        ).toEqual({
            kind: 'full',
            refundedMinor: 1800000,
            totalMinor: 1800000,
            remainingMinor: null,
            refundedAt: AT
        });
    });

    it('describes a partial refund with the amount that remains', () => {
        expect(
            describeReceiptRefund({
                receipt: {
                    amountMinor: 1800000,
                    refund: { refundedAmountMinor: 500000, refundedAt: AT }
                }
            })
        ).toEqual({
            kind: 'partial',
            refundedMinor: 500000,
            totalMinor: 1800000,
            remainingMinor: 1300000,
            refundedAt: AT
        });
    });

    it('calls a refund full when the receipt has no amount to compare with', () => {
        const view = describeReceiptRefund({
            receipt: { amountMinor: null, refund: { refundedAmountMinor: 100, refundedAt: null } }
        });
        expect(view?.kind).toBe('full');
        expect(view?.remainingMinor).toBeNull();
        expect(view?.refundedAt).toBeNull();
    });

    it('returns null for a receipt that was not refunded', () => {
        expect(
            describeReceiptRefund({ receipt: { amountMinor: 1800000, refund: null } })
        ).toBeNull();
    });
});
