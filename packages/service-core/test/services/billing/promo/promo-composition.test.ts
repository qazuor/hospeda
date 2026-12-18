import { describe, expect, it } from 'vitest';
import {
    composePromoAmount,
    composePromoSchedule,
    type PromoDiscount
} from '../../../../src/services/billing/promo/promo-composition.js';
import { ServiceError } from '../../../../src/types/index.js';

function permutations<T>(items: readonly T[]): T[][] {
    if (items.length < 2) return [[...items]];
    return items.flatMap((item, index) =>
        permutations(items.filter((_, itemIndex) => itemIndex !== index)).map((rest) => [
            item,
            ...rest
        ])
    );
}

describe('TEST:B9b:1 AC:B9b:1 the promo composition', () => {
    it('applies percentages before fixed discounts: 1,000 with 20% and 100 is 700, never 720', () => {
        const promos = [
            { discountKind: 'PERCENTAGE', value: 20 },
            { discountKind: 'FIXED', value: 10_000 }
        ] as const satisfies readonly PromoDiscount[];
        for (const order of permutations(promos))
            expect(composePromoAmount({ listAmountMinor: 100_000, promos: order })).toEqual({
                amountMinor: 70_000
            });
    });

    it('composes 15% and 10% on 9,999 as 7,649.23 in every input order', () => {
        const promos = [
            { discountKind: 'PERCENTAGE', value: 15 },
            { discountKind: 'PERCENTAGE', value: 10 }
        ] as const satisfies readonly PromoDiscount[];
        for (const order of permutations(promos))
            expect(composePromoAmount({ listAmountMinor: 999_900, promos: order })).toEqual({
                amountMinor: 764_923
            });
    });

    it('does one final downward rounding, clamps at zero, and leaves the list unchanged without promos', () => {
        expect(
            composePromoAmount({
                listAmountMinor: 105,
                promos: [
                    { discountKind: 'PERCENTAGE', value: 10 },
                    { discountKind: 'PERCENTAGE', value: 10 }
                ]
            })
        ).toEqual({ amountMinor: 85 });
        expect(
            composePromoAmount({
                listAmountMinor: 80,
                promos: [{ discountKind: 'PERCENTAGE', value: 100 }]
            })
        ).toEqual({ amountMinor: 0 });
        expect(
            composePromoAmount({
                listAmountMinor: 80,
                promos: [
                    { discountKind: 'PERCENTAGE', value: 100 },
                    { discountKind: 'FIXED', value: 1 }
                ]
            })
        ).toEqual({ amountMinor: 0 });
        expect(composePromoAmount({ listAmountMinor: 80, promos: [] })).toEqual({
            amountMinor: 80
        });
    });

    it('rejects invalid list amounts and discount values with the validation reason', () => {
        const invalidCases: Array<{
            readonly listAmountMinor: number;
            readonly promos: PromoDiscount[];
        }> = [
            { listAmountMinor: -1, promos: [] },
            { listAmountMinor: 1.5, promos: [] },
            { listAmountMinor: Number.MAX_SAFE_INTEGER + 1, promos: [] },
            { listAmountMinor: 100, promos: [{ discountKind: 'PERCENTAGE', value: 0 }] },
            { listAmountMinor: 100, promos: [{ discountKind: 'PERCENTAGE', value: 101 }] },
            { listAmountMinor: 100, promos: [{ discountKind: 'PERCENTAGE', value: 1.5 }] },
            { listAmountMinor: 100, promos: [{ discountKind: 'FIXED', value: 0 }] },
            { listAmountMinor: 100, promos: [{ discountKind: 'FIXED', value: -1 }] }
        ];
        for (const input of invalidCases) {
            try {
                composePromoAmount(input);
                expect.fail('Expected invalid promo composition input to throw');
            } catch (error) {
                expect(error).toBeInstanceOf(ServiceError);
                expect(error).toMatchObject({
                    code: 'VALIDATION_ERROR',
                    reason: 'PROMO_COMPOSITION_INVALID_INPUT'
                });
            }
        }
    });

    it('matches an independently calculated BigInt reference for large values', () => {
        const factors = [37n, 61n, 88n];
        const expected = Number(
            (200_000_000n * factors[0]! * factors[1]! * factors[2]!) / 1_000_000n
        );
        expect(
            composePromoAmount({
                listAmountMinor: 200_000_000,
                promos: [
                    { discountKind: 'PERCENTAGE', value: 63 },
                    { discountKind: 'PERCENTAGE', value: 39 },
                    { discountKind: 'PERCENTAGE', value: 12 }
                ]
            })
        ).toEqual({ amountMinor: expected });
    });

    it('does not mutate its promo input', () => {
        const promos: PromoDiscount[] = [
            { discountKind: 'FIXED', value: 1_000 },
            { discountKind: 'PERCENTAGE', value: 10 }
        ];
        const original = structuredClone(promos);
        composePromoAmount({ listAmountMinor: 10_000, promos });
        expect(promos).toEqual(original);
    });
});

describe('HOS-3143 the promo schedule', () => {
    it('steps down promo by promo when stackable promos of different lengths end', () => {
        // Arrange: 20% for 1 charge and 10% for 3 charges on ARS 1,000.
        const promos = [
            { discountKind: 'PERCENTAGE', value: 20, charges: 1 },
            { discountKind: 'PERCENTAGE', value: 10, charges: 3 }
        ] as const;

        // Act
        const schedule = composePromoSchedule({ listAmountMinor: 100_000, promos });

        // Assert: 720 once, 900 for charges 2-3, the list price from the 4th on.
        expect(schedule).toEqual({
            amountMinor: 72_000,
            chargesLeft: 1,
            later: [
                { fromCharge: 2, amountMinor: 90_000 },
                { fromCharge: 4, amountMinor: 100_000 }
            ]
        });
    });

    it('keeps a FOREVER promo after the finite ones end, never the list price', () => {
        const schedule = composePromoSchedule({
            listAmountMinor: 100_000,
            promos: [
                { discountKind: 'PERCENTAGE', value: 50, charges: 1 },
                { discountKind: 'PERCENTAGE', value: 10, charges: null }
            ]
        });

        expect(schedule).toEqual({
            amountMinor: 45_000,
            chargesLeft: 1,
            later: [{ fromCharge: 2, amountMinor: 90_000 }]
        });
    });

    it('has no later step when every promo lasts forever', () => {
        const schedule = composePromoSchedule({
            listAmountMinor: 100_000,
            promos: [{ discountKind: 'FIXED', value: 10_000, charges: null }]
        });

        expect(schedule).toEqual({ amountMinor: 90_000, chargesLeft: null, later: [] });
    });

    it('merges promos that end on the same charge into one step', () => {
        const schedule = composePromoSchedule({
            listAmountMinor: 100_000,
            promos: [
                { discountKind: 'PERCENTAGE', value: 20, charges: 2 },
                { discountKind: 'FIXED', value: 5_000, charges: 2 }
            ]
        });

        expect(schedule.later).toEqual([{ fromCharge: 3, amountMinor: 100_000 }]);
    });
});
