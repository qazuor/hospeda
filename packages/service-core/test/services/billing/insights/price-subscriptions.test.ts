import { describe, expect, it } from 'vitest';
import {
    type MoneySubscription,
    priceSubscriptions
} from '../../../../src/services/billing/insights/price-subscriptions.js';

/** An executor that fails on any use: these rows must be refused before reading anything. */
const noDatabase = new Proxy(
    {},
    {
        get() {
            throw new Error('the database must not be read');
        }
    }
) as never;

function row(overrides: Partial<MoneySubscription>): MoneySubscription {
    return {
        id: crypto.randomUUID(),
        class: 'PRINCIPAL',
        paymentMethod: 'CARD',
        planVersionId: crypto.randomUUID(),
        billingOptionId: crypto.randomUUID(),
        ...overrides
    };
}

describe('priceSubscriptions, AC-F7a-1.2', () => {
    it.each([
        ['an agreement class', { class: 'ACUERDO' }, 'UNKNOWN_KIND'],
        ['a receipt tombstone', { class: 'LAPIDA' }, 'UNKNOWN_KIND'],
        ['an agreement payment method', { paymentMethod: 'AGREEMENT' }, 'UNKNOWN_KIND'],
        ['no payment method', { paymentMethod: null }, 'UNKNOWN_KIND'],
        [
            'a complement paid by agreement',
            { class: 'COMPLEMENTO', paymentMethod: 'AGREEMENT' },
            'UNKNOWN_KIND'
        ],
        ['no billing option', { billingOptionId: null }, 'NO_ANCHOR'],
        ['no plan version', { planVersionId: null }, 'NO_ANCHOR']
    ] as const)('returns UNPRICED for %s', async (_label, overrides, reason) => {
        const subscription = row(overrides);

        const prices = await priceSubscriptions({ rows: [subscription], executor: noDatabase });

        expect([...prices]).toEqual([[subscription.id, { kind: 'UNPRICED', reason }]]);
    });

    it('returns an empty map for no rows', async () => {
        expect((await priceSubscriptions({ rows: [], executor: noDatabase })).size).toBe(0);
    });
});
