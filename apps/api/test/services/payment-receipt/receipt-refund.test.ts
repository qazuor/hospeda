import type { ReceiptSnapshot } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildReceiptContent } from '../../../src/services/payment-receipt/receipt-content';
import { EMPTY_RECEIPT_DETAILS } from '../../../src/services/payment-receipt/receipt-details-read';
import type { OwnReceipt } from '../../../src/services/payment-receipt/receipt-read';
import {
    buildReceiptRefund,
    classifyReceiptRefund,
    describeReceiptRefund,
    resolveReceiptPaidTotal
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

describe('one total for the list and the PDF (HOS-3027)', () => {
    // A promo discount: the payment row says 18.000 but the snapshot proved 15.300 paid.
    const snapshot: ReceiptSnapshot = {
        schemaVersion: 1,
        amounts: {
            currency: 'ARS',
            subtotalMinor: 1800000,
            discounts: [
                { code: 'LITORAL15', discountKind: 'FIXED', value: 270000, amountMinor: 270000 }
            ],
            totalMinor: 1530000,
            totalSource: 'CHARGED'
        },
        plan: null,
        vertical: 'accommodation',
        cycle: 'monthly',
        period: { start: '2026-11-07T03:00:00.000Z', end: '2026-12-07T03:00:00.000Z' }
    };
    const base: OwnReceipt = {
        id: '11111111-1111-4111-8111-111111111111',
        receiptNumber: 42,
        issuedAt: new Date('2026-11-07T15:00:00.000Z'),
        payerName: null,
        payerEmail: null,
        amountMinor: 1800000,
        currency: 'ARS',
        concept: { kind: 'PLAN', name: 'Pro' },
        snapshot
    };

    it('resolves the snapshot total over the payment amount', () => {
        expect(resolveReceiptPaidTotal({ receipt: base })).toEqual({
            minor: 1530000,
            currency: 'ARS'
        });
        expect(resolveReceiptPaidTotal({ receipt: { ...base, snapshot: null } })).toEqual({
            minor: 1800000,
            currency: 'ARS'
        });
    });

    it('gives the list and the PDF the same full verdict when the refund equals the snapshot total', () => {
        const receipt = { ...base, refund: { refundedAmountMinor: 1530000, refundedAt: AT } };

        const verdict = describeReceiptRefund({ receipt });
        const pdf = buildReceiptContent({ receipt, details: EMPTY_RECEIPT_DETAILS }).refund;

        expect(verdict?.kind).toBe('full');
        expect(verdict?.totalMinor).toBe(1530000);
        expect(pdf?.title).toBe('Devuelto');
        expect(pdf?.rows.map((row) => row.label)).not.toContain('Importe que queda');
    });

    it('gives both the same partial verdict and the same remaining amount', () => {
        const receipt = { ...base, refund: { refundedAmountMinor: 500000, refundedAt: AT } };

        const verdict = describeReceiptRefund({ receipt });
        const pdf = buildReceiptContent({ receipt, details: EMPTY_RECEIPT_DETAILS }).refund;

        expect(verdict?.kind).toBe('partial');
        expect(verdict?.remainingMinor).toBe(1030000);
        expect(pdf?.title).toBe('Devuelto parcialmente');
        expect(pdf?.rows).toContainEqual({ label: 'Importe que queda', value: '$10.300,00' });
    });
});
