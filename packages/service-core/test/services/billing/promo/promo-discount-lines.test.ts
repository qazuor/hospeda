import { describe, expect, it } from 'vitest';
import {
    chargedReceiptAmounts,
    takeReceiptSnapshot
} from '../../../../src/services/billing/payment/receipt-snapshot.js';
import { composePromoAmount } from '../../../../src/services/billing/promo/promo-composition.js';
import {
    allocatePromoDiscountLines,
    type PromoDiscountLineInput
} from '../../../../src/services/billing/promo/promo-discount-lines.js';

const pct = (code: string, value: number): PromoDiscountLineInput => ({
    code,
    discountKind: 'PERCENTAGE',
    value
});
const fixed = (code: string, value: number): PromoDiscountLineInput => ({
    code,
    discountKind: 'FIXED',
    value
});

/** Deterministic PRNG so the property test is reproducible. */
function prng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) >>> 0;
        return state / 2 ** 32;
    };
}

describe('HOS-2687 allocatePromoDiscountLines', () => {
    it('gives one line per promo, in input order, for 20% and a fixed 10000 on 100000', () => {
        // Arrange
        const promos = [fixed('FIX100', 10_000), pct('VEINTE', 20)];

        // Act
        const result = allocatePromoDiscountLines({ listAmountMinor: 100_000, promos });

        // Assert
        expect(result.totalMinor).toBe(70_000);
        expect(result.lines).toEqual([
            { code: 'FIX100', discountKind: 'FIXED', value: 10_000, amountMinor: 10_000 },
            { code: 'VEINTE', discountKind: 'PERCENTAGE', value: 20, amountMinor: 20_000 }
        ]);
    });

    it('rounds down once overall: 15% and 10% on 999900 is 149985 + 84992, total 764923', () => {
        // Arrange: 999900 * 0.85 = 849915; * 0.9 = 764923.5 -> 764923
        const result = allocatePromoDiscountLines({
            listAmountMinor: 999_900,
            promos: [pct('A', 15), pct('B', 10)]
        });

        // Assert
        expect(result.totalMinor).toBe(764_923);
        expect(result.lines.map((line) => line.amountMinor)).toEqual([149_985, 84_992]);
        expect(result.totalMinor).toBe(
            composePromoAmount({ listAmountMinor: 999_900, promos: [pct('A', 15), pct('B', 10)] })
                .amountMinor
        );
    });

    it('caps fixed discounts at what is left, never below zero', () => {
        const result = allocatePromoDiscountLines({
            listAmountMinor: 5_000,
            promos: [fixed('BIG', 4_000), fixed('BIGGER', 4_000)]
        });

        expect(result.totalMinor).toBe(0);
        expect(result.lines.map((line) => line.amountMinor)).toEqual([4_000, 1_000]);
    });

    it('returns the list price and no lines without promos', () => {
        expect(allocatePromoDiscountLines({ listAmountMinor: 250_000, promos: [] })).toEqual({
            totalMinor: 250_000,
            lines: []
        });
    });

    it('always sums exactly to list minus total and matches the composition (1000 random cases)', () => {
        // Arrange
        const random = prng(2687);
        for (let run = 0; run < 1_000; run++) {
            const listAmountMinor = Math.floor(random() * 5_000_000);
            const count = Math.floor(random() * 4);
            const promos = Array.from({ length: count }, (_, index) =>
                random() < 0.6
                    ? pct(`P${index}`, 1 + Math.floor(random() * 100))
                    : fixed(`F${index}`, 1 + Math.floor(random() * 300_000))
            );

            // Act
            const result = allocatePromoDiscountLines({ listAmountMinor, promos });

            // Assert
            const sum = result.lines.reduce((total, line) => total + line.amountMinor, 0);
            expect(listAmountMinor - sum).toBe(result.totalMinor);
            expect(result.totalMinor).toBe(
                composePromoAmount({ listAmountMinor, promos }).amountMinor
            );
            for (const line of result.lines) expect(line.amountMinor).toBeGreaterThanOrEqual(0);
        }
    });

    it('rejects invalid inputs', () => {
        expect(() => allocatePromoDiscountLines({ listAmountMinor: -1, promos: [] })).toThrow(
            RangeError
        );
        expect(() =>
            allocatePromoDiscountLines({ listAmountMinor: 100, promos: [pct('X', 101)] })
        ).toThrow(RangeError);
        expect(() =>
            allocatePromoDiscountLines({ listAmountMinor: 100, promos: [fixed('X', 0)] })
        ).toThrow(RangeError);
    });
});

describe('HOS-2687 chargedReceiptAmounts', () => {
    it('stores the breakdown when list price and promos reproduce the charge', () => {
        const amounts = chargedReceiptAmounts({
            listAmountMinor: 250_000,
            listCurrency: 'ARS',
            promos: [pct('VEINTE', 20), fixed('MIL', 100_000)],
            chargedMinor: 100_000,
            chargedCurrency: 'ARS'
        });

        expect(amounts).toEqual({
            currency: 'ARS',
            subtotalMinor: 250_000,
            discounts: [
                { code: 'VEINTE', discountKind: 'PERCENTAGE', value: 20, amountMinor: 50_000 },
                { code: 'MIL', discountKind: 'FIXED', value: 100_000, amountMinor: 100_000 }
            ],
            totalMinor: 100_000,
            totalSource: 'CHARGED'
        });
    });

    it('leaves the amounts out when the charge does not match (never invents a discount)', () => {
        expect(
            chargedReceiptAmounts({
                listAmountMinor: 250_000,
                listCurrency: 'ARS',
                promos: [pct('VEINTE', 20)],
                chargedMinor: 199_999,
                chargedCurrency: 'ARS'
            })
        ).toBeNull();
        expect(
            chargedReceiptAmounts({
                listAmountMinor: 250_000,
                listCurrency: 'ARS',
                promos: [],
                chargedMinor: 250_000,
                chargedCurrency: 'USD'
            })
        ).toBeNull();
    });
});

describe('HOS-2687 takeReceiptSnapshot never blocks the payment', () => {
    const fakeTx = {
        transaction: async (fn: (savepoint: unknown) => Promise<unknown>) => fn({})
    } as unknown as Parameters<typeof takeReceiptSnapshot>[0]['tx'];
    const valid = {
        schemaVersion: 1 as const,
        amounts: null,
        plan: null,
        vertical: 'accommodation',
        cycle: 'monthly' as const,
        period: null
    };

    it('returns the validated snapshot', async () => {
        await expect(
            takeReceiptSnapshot({ tx: fakeTx, context: {}, build: async () => valid })
        ).resolves.toEqual(valid);
    });

    it('turns a failing build into null instead of throwing', async () => {
        await expect(
            takeReceiptSnapshot({
                tx: fakeTx,
                context: { paymentId: 'p' },
                build: async () => {
                    throw new Error('read failed');
                }
            })
        ).resolves.toBeNull();
    });

    it('turns an invalid shape (discounts not adding up) into null', async () => {
        await expect(
            takeReceiptSnapshot({
                tx: fakeTx,
                context: {},
                build: async () => ({
                    ...valid,
                    amounts: {
                        currency: 'ARS',
                        subtotalMinor: 1000,
                        discounts: [
                            { code: 'X', discountKind: 'FIXED', value: 100, amountMinor: 100 }
                        ],
                        totalMinor: 1000,
                        totalSource: 'CHARGED'
                    }
                })
            })
        ).resolves.toBeNull();
    });
});
