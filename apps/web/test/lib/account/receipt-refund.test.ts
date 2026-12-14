import type { OwnReceipt } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { describeReceiptRefund } from '../../../src/lib/account/receipt-refund';

const AT = '2026-12-13T21:44:00.000Z';

const refund = (over: Partial<NonNullable<OwnReceipt['refund']>>): OwnReceipt['refund'] => ({
    kind: 'full',
    refundedAmountMinor: 1800000,
    refundedAt: AT,
    totalMinor: 1800000,
    remainingMinor: null,
    currency: 'ARS',
    ...over
});

describe('describeReceiptRefund', () => {
    it('passes a full refund through with its amount, date and currency', () => {
        expect(describeReceiptRefund({ receipt: { refund: refund({}) } })).toEqual({
            kind: 'full',
            refundedMinor: 1800000,
            totalMinor: 1800000,
            remainingMinor: null,
            refundedAt: AT,
            currency: 'ARS'
        });
    });

    it('passes a partial refund through with what remains, as the API decided it', () => {
        const view = describeReceiptRefund({
            receipt: {
                refund: refund({
                    kind: 'partial',
                    refundedAmountMinor: 500000,
                    remainingMinor: 1300000
                })
            }
        });
        expect(view?.kind).toBe('partial');
        expect(view?.refundedMinor).toBe(500000);
        expect(view?.remainingMinor).toBe(1300000);
    });

    it('keeps an unknown verdict unknown, never full', () => {
        const view = describeReceiptRefund({
            receipt: {
                refund: refund({
                    kind: 'unknown',
                    refundedAmountMinor: 500000,
                    totalMinor: null,
                    currency: null,
                    refundedAt: null
                })
            }
        });
        expect(view).toEqual({
            kind: 'unknown',
            refundedMinor: 500000,
            totalMinor: null,
            remainingMinor: null,
            refundedAt: null,
            currency: null
        });
    });

    it('returns null for a receipt that was not refunded, or from an older API', () => {
        expect(describeReceiptRefund({ receipt: { refund: null } })).toBeNull();
        expect(describeReceiptRefund({ receipt: {} })).toBeNull();
    });
});
