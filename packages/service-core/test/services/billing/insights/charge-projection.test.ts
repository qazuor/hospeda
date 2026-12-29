import { expect, it } from 'vitest';
import { projectCharges } from '../../../../src/services/billing/insights/charge-projection.js';

const price = { listAmountMinor: 1000, everyMonths: 1, promos: [] };

it.each([
    ['2026-01-31T01:30:00Z', '2026-02-28T01:30:00Z', '2026-03-28T01:30:00Z'],
    ['2026-02-01T01:30:00Z', '2026-03-01T01:30:00Z', '2026-04-01T01:30:00Z'],
    ['2028-01-31T21:00:00Z', '2028-02-29T21:00:00Z', '2028-03-29T21:00:00Z']
])('preserves the first anchor and chains the UTC cadence from %s', (...expected) => {
    const result = projectCharges({
        price,
        nextChargeAt: new Date(expected[0]),
        now: new Date(expected[0]),
        until: new Date(`${expected[0].slice(0, 4)}-04-01T03:00:00Z`)
    });
    expect(result.charges.map(({ chargeAt }) => chargeAt.toISOString())).toEqual(
        expected.map((date) => new Date(date).toISOString())
    );
    expect(result.charges.map(({ month }) => month.slice(5))).toEqual(['01', '02', '03']);
});

it('discounts the first two projected charges and prices the remaining four at list', () => {
    const now = new Date('2026-01-05T15:00:00Z');
    const projected = projectCharges({
        price: {
            ...price,
            promos: [{ discountKind: 'FIXED', value: 125, charges: 2 }]
        },
        nextChargeAt: now,
        now,
        until: new Date('2026-07-01T03:00:00Z')
    });
    expect(projected.charges.map(({ amountMinor }) => amountMinor)).toEqual([
        875, 875, 1000, 1000, 1000, 1000
    ]);
});

it('books a single long-overdue charge in the current month, without consuming promos on skipped cycles', () => {
    const now = new Date('2026-03-20T15:00:00Z');
    const until = new Date('2026-05-01T03:00:00Z');
    const nextChargeAt = new Date('2024-01-15T15:00:00Z');
    const result = projectCharges({
        price: {
            ...price,
            promos: [{ discountKind: 'FIXED', value: 125, charges: 2 }]
        },
        nextChargeAt,
        now,
        until
    });
    expect(result.charges).toEqual([
        { month: '2026-03', chargeAt: nextChargeAt, amountMinor: 875 },
        { month: '2026-04', chargeAt: new Date('2026-04-15T15:00:00Z'), amountMinor: 875 }
    ]);
    expect(projectCharges({ price: null, nextChargeAt, now, until })).toEqual({
        charges: [],
        unpricedCount: 1
    });
    expect(
        projectCharges({ price: { ...price, everyMonths: 12 }, nextChargeAt: now, now, until })
            .charges
    ).toEqual([{ month: '2026-03', chargeAt: now, amountMinor: 1000 }]);
});
