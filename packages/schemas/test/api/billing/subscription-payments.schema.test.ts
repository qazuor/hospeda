import { describe, expect, it } from 'vitest';
import { SubscriptionPaymentsResponseSchema } from '../../../src/api/billing/subscription-payments.schema.js';

const item = {
    id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
    amount: 10000,
    currency: 'ARS',
    status: 'SUCCEEDED',
    factAt: '2026-10-01T13:00:00.000Z',
    refundedAmount: 0,
    settleable: true
} as const;

describe('HOS-2929 SubscriptionPaymentsResponseSchema', () => {
    it('accepts every payment status and an empty list', () => {
        const statuses = [
            'PENDING',
            'SUCCEEDED',
            'FAILED',
            'PARTIALLY_REFUNDED',
            'REFUNDED',
            'CHARGED_BACK'
        ];
        expect(
            SubscriptionPaymentsResponseSchema.safeParse({
                items: statuses.map((status) => ({ ...item, status }))
            }).success
        ).toBe(true);
        expect(SubscriptionPaymentsResponseSchema.safeParse({ items: [] }).success).toBe(true);
    });

    it('rejects an unknown status, a bad id, a bad date and a negative amount', () => {
        for (const invalid of [
            { ...item, status: 'LOST' },
            { ...item, id: 'not-a-uuid' },
            { ...item, factAt: 'yesterday' },
            { ...item, refundedAmount: -1 },
            { ...item, settleable: undefined }
        ]) {
            expect(SubscriptionPaymentsResponseSchema.safeParse({ items: [invalid] }).success).toBe(
                false
            );
        }
    });
});
