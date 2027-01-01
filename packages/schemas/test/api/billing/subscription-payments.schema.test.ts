import { describe, expect, it } from 'vitest';
import { SubscriptionPaymentsResponseSchema } from '../../../src/api/billing/subscription-payments.schema.js';

const subscription = {
    type: 'subscription',
    id: '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    name: 'Ana Pérez · Profesional',
    context: [],
    status: 'ok'
} as const;

const item = {
    id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
    amount: 10000,
    currency: 'ARS',
    status: 'SUCCEEDED',
    factAt: '2026-10-01T13:00:00.000Z',
    refundedAmount: 0,
    settleable: true,
    ref: {
        type: 'payment',
        id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
        name: {
            kind: 'payment',
            amountMinor: 10000,
            currency: 'ARS',
            paidAt: '2026-10-01T13:00:00.000Z'
        },
        context: [{ kind: 'text', value: 'ana@example.test' }],
        status: 'ok'
    }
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
                subscription,
                items: statuses.map((status) => ({ ...item, status }))
            }).success
        ).toBe(true);
        expect(
            SubscriptionPaymentsResponseSchema.safeParse({ subscription, items: [] }).success
        ).toBe(true);
    });

    it('rejects an unknown status, a bad id, a bad date and a negative amount', () => {
        for (const invalid of [
            { ...item, status: 'LOST' },
            { ...item, id: 'not-a-uuid' },
            { ...item, factAt: 'yesterday' },
            { ...item, refundedAmount: -1 },
            { ...item, settleable: undefined },
            { ...item, ref: undefined }
        ]) {
            expect(
                SubscriptionPaymentsResponseSchema.safeParse({ subscription, items: [invalid] })
                    .success
            ).toBe(false);
        }
    });

    it('rejects a list that does not say whose subscription it is (HOS-4581)', () => {
        expect(SubscriptionPaymentsResponseSchema.safeParse({ items: [item] }).success).toBe(false);
    });
});
