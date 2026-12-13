import { describe, expect, it } from 'vitest';
import {
    buildReceiptRefund,
    classifyReceiptRefund
} from '../../../src/services/payment-receipt/receipt-refund';

const AT = new Date('2026-12-13T21:44:00.000Z');

describe('buildReceiptRefund', () => {
    it('shows a full refund of a payment with its amount and date', () => {
        expect(
            buildReceiptRefund({
                paymentRefundedMinor: 1800000,
                executedSumMinor: 1800000,
                lastExecutedAt: AT
            })
        ).toEqual({ refundedAmountMinor: 1800000, refundedAt: AT });
    });

    it('shows a partial refund with the amount refunded so far', () => {
        expect(
            buildReceiptRefund({
                paymentRefundedMinor: 500000,
                executedSumMinor: 500000,
                lastExecutedAt: AT
            })
        ).toEqual({ refundedAmountMinor: 500000, refundedAt: AT });
    });

    it('trusts the payment column even when no executed refund row is found', () => {
        expect(
            buildReceiptRefund({
                paymentRefundedMinor: 1800000,
                executedSumMinor: 0,
                lastExecutedAt: null
            })
        ).toEqual({ refundedAmountMinor: 1800000, refundedAt: null });
    });

    it('uses the executed refunds of a manual payment, which has no refunded column', () => {
        expect(
            buildReceiptRefund({
                paymentRefundedMinor: null,
                executedSumMinor: 300000,
                lastExecutedAt: AT
            })
        ).toEqual({ refundedAmountMinor: 300000, refundedAt: AT });
    });

    it('returns null when nothing was refunded', () => {
        expect(
            buildReceiptRefund({
                paymentRefundedMinor: 0,
                executedSumMinor: 0,
                lastExecutedAt: null
            })
        ).toBeNull();
        expect(
            buildReceiptRefund({
                paymentRefundedMinor: null,
                executedSumMinor: 0,
                lastExecutedAt: null
            })
        ).toBeNull();
    });
});

describe('classifyReceiptRefund', () => {
    it('is full when the refund equals the amount paid', () => {
        expect(classifyReceiptRefund({ refundedMinor: 1800000, totalMinor: 1800000 })).toBe('full');
    });
    it('is partial when the refund is below the amount paid', () => {
        expect(classifyReceiptRefund({ refundedMinor: 500000, totalMinor: 1800000 })).toBe(
            'partial'
        );
    });
    it('is unknown, never full, when the amount paid is unknown', () => {
        expect(classifyReceiptRefund({ refundedMinor: 500000, totalMinor: null })).toBe('unknown');
    });
});
