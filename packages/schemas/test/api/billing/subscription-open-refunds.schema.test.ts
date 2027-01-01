import { describe, expect, it } from 'vitest';
import { SubscriptionOpenRefundsResponseSchema } from '../../../src/api/billing/subscription-open-refunds.schema.js';

const item = {
    refundId: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
    refundAmount: 1200,
    status: 'REQUESTED',
    providerRejection: null,
    reason: 'REVOCATION',
    requestedAt: '2026-10-19T12:00:00.000Z',
    payment: {
        source: 'PAYMENT',
        id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
        ref: {
            type: 'payment',
            id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
            name: {
                kind: 'payment',
                amountMinor: 10000,
                currency: 'ARS',
                paidAt: '2026-10-01T13:00:00.000Z'
            },
            context: [{ kind: 'text', value: 'ana@example.test' }],
            status: 'ok'
        }
    },
    providerRefundWindow: { open: true, closesAt: '2027-04-17T12:00:00.000Z' }
} as const;

describe('TEST:1711:8 AC:1711:10 SubscriptionOpenRefundsResponseSchema', () => {
    it('TEST:1711:8 AC:1711:10 accepts payment and manual payment requests and an empty list', () => {
        expect(
            SubscriptionOpenRefundsResponseSchema.safeParse({
                items: [
                    item,
                    {
                        ...item,
                        payment: { ...item.payment, source: 'MANUAL_PAYMENT' },
                        providerRefundWindow: null
                    }
                ]
            }).success
        ).toBe(true);
        expect(SubscriptionOpenRefundsResponseSchema.safeParse({ items: [] }).success).toBe(true);
    });

    it('TEST:1711:8 AC:1711:10 rejects invalid amount, source, requested time, and refund id', () => {
        for (const invalid of [
            { ...item, refundAmount: 0 },
            { ...item, payment: { ...item.payment, source: 'ADDON' } },
            { ...item, payment: { ...item.payment, ref: undefined } },
            { ...item, requestedAt: 'not-a-date' },
            { ...item, refundId: 'not-a-uuid' },
            { ...item, providerRefundWindow: { open: true, closesAt: 'invalid' } }
        ]) {
            expect(
                SubscriptionOpenRefundsResponseSchema.safeParse({ items: [invalid] }).success
            ).toBe(false);
        }
    });

    it('requires provider rejection details exactly for FAILED requests', () => {
        const rejection = {
            code: 'REJECTED',
            message: 'Mercado Pago request failed (401)',
            detail: 'Unauthorized use of live credentials',
            rejectedAt: '2026-10-19T12:00:00.000Z'
        };
        expect(
            SubscriptionOpenRefundsResponseSchema.safeParse({
                items: [{ ...item, status: 'FAILED', providerRejection: rejection }]
            }).success
        ).toBe(true);
        expect(
            SubscriptionOpenRefundsResponseSchema.safeParse({
                items: [{ ...item, status: 'FAILED' }]
            }).success
        ).toBe(false);
        expect(
            SubscriptionOpenRefundsResponseSchema.safeParse({
                items: [{ ...item, providerRejection: rejection }]
            }).success
        ).toBe(false);
    });

    it('accepts a FAILED request whose rejection message was never recorded (HOS-2893)', () => {
        const rejection = {
            code: 'REJECTED',
            message: null,
            detail: null,
            rejectedAt: '2026-10-19T12:00:00.000Z'
        };
        expect(
            SubscriptionOpenRefundsResponseSchema.safeParse({
                items: [{ ...item, status: 'FAILED', providerRejection: rejection }]
            }).success
        ).toBe(true);
    });
});
