/**
 * @file combine-unit-groups.test.ts
 * @description One case per acceptance criterion of the unit combinations (HOS-55, US-9),
 * plus the input limits. Exactness is covered by combine-unit-groups.bruteforce.test.ts.
 */

import { describe, expect, it } from 'vitest';
import {
    type CombinableUnitGroup,
    type CombineUnitGroupsResult,
    combineUnitGroups
} from '../src/index';

function group(overrides: Partial<CombinableUnitGroup> & { id: string }): CombinableUnitGroup {
    return {
        capacity: 2,
        priceMinor: 1000,
        currency: 'ARS',
        available: 1,
        saleMode: 'UNIT',
        ...overrides
    };
}

function combine(groups: readonly CombinableUnitGroup[], guests: number): CombineUnitGroupsResult {
    return combineUnitGroups({ groups, currency: 'ARS', guests, maxResults: 3 });
}

describe('combineUnitGroups', () => {
    describe('ranking', () => {
        it('returns up to 3 options that lodge the party, cheapest first (AC-9.2)', () => {
            // Arrange
            const groups = [
                group({ id: 'for-2', capacity: 2, priceMinor: 3000, available: 4 }),
                group({ id: 'for-4', capacity: 4, priceMinor: 5000, available: 2 }),
                group({ id: 'for-6', capacity: 6, priceMinor: 6500, available: 2 })
            ];

            // Act
            const result = combine(groups, 8);

            // Assert
            expect(result).toEqual({
                maxGuests: 28,
                options: [
                    {
                        items: [
                            { groupId: 'for-2', count: 1 },
                            { groupId: 'for-6', count: 1 }
                        ],
                        totalMinor: 9500,
                        places: 8
                    },
                    { items: [{ groupId: 'for-4', count: 2 }], totalMinor: 10000, places: 8 },
                    {
                        items: [
                            { groupId: 'for-2', count: 2 },
                            { groupId: 'for-4', count: 1 }
                        ],
                        totalMinor: 11000,
                        places: 8
                    }
                ]
            });
        });

        it('puts the option with fewer empty places first when the price ties (AC-9.3)', () => {
            // Arrange: the roomier group comes first and both options use one piece
            const groups = [
                group({ id: 'for-5', capacity: 5, priceMinor: 4000 }),
                group({ id: 'for-4', capacity: 4, priceMinor: 4000 })
            ];

            // Act
            const { options } = combine(groups, 4);

            // Assert
            expect(options.map(({ places }) => places)).toEqual([4, 5]);
        });

        it('puts the option with fewer pieces first when price and places tie (AC-9.3)', () => {
            // Arrange
            const groups = [
                group({ id: 'for-2', capacity: 2, priceMinor: 2000, available: 2 }),
                group({ id: 'for-4', capacity: 4, priceMinor: 4000 })
            ];

            // Act
            const { options } = combine(groups, 4);

            // Assert
            expect(options.map(({ items }) => items)).toEqual([
                [{ groupId: 'for-4', count: 1 }],
                [{ groupId: 'for-2', count: 2 }]
            ]);
        });

        it('falls back to the order of the input groups when everything else ties', () => {
            // Arrange
            const groups = [group({ id: 'a', available: 2 }), group({ id: 'b', available: 2 })];

            // Act
            const { options } = combine(groups, 4);

            // Assert
            expect(options.map(({ items }) => items)).toEqual([
                [{ groupId: 'a', count: 2 }],
                [
                    { groupId: 'a', count: 1 },
                    { groupId: 'b', count: 1 }
                ],
                [{ groupId: 'b', count: 2 }]
            ]);
        });
    });

    describe('valid options', () => {
        it('never suggests a combination with a spare unit (AC-9.4)', () => {
            // Arrange: for-2 + for-4 also lodges 4 people, but for-2 would be spare
            const groups = [
                group({ id: 'for-2', capacity: 2, priceMinor: 100 }),
                group({ id: 'for-4', capacity: 4, priceMinor: 5000 })
            ];

            // Act
            const { options } = combine(groups, 4);

            // Assert
            expect(options).toEqual([
                { items: [{ groupId: 'for-4', count: 1 }], totalMinor: 5000, places: 4 }
            ]);
        });

        it('never uses more units than the available ones (AC-9.5)', () => {
            // Arrange: three cheap units would win if the group had them
            const groups = [
                group({ id: 'cheap', capacity: 2, priceMinor: 100, available: 2 }),
                group({ id: 'pricey', capacity: 2, priceMinor: 9000, available: 3 })
            ];

            // Act
            const { options } = combine(groups, 6);

            // Assert
            expect(options.map(({ items }) => items)).toEqual([
                [
                    { groupId: 'cheap', count: 2 },
                    { groupId: 'pricey', count: 1 }
                ],
                [
                    { groupId: 'cheap', count: 1 },
                    { groupId: 'pricey', count: 2 }
                ],
                [{ groupId: 'pricey', count: 3 }]
            ]);
        });

        it('takes a dorm bed by bed and charges only the used beds (AC-9.9)', () => {
            // Arrange
            const groups = [
                group({ id: 'dorm', capacity: 6, priceMinor: 15000, saleMode: 'BED' }),
                group({ id: 'private', capacity: 2, priceMinor: 40000 })
            ];

            // Act
            const result = combine(groups, 7);

            // Assert
            expect(result).toEqual({
                maxGuests: 8,
                options: [
                    {
                        items: [
                            { groupId: 'dorm', count: 5 },
                            { groupId: 'private', count: 1 }
                        ],
                        totalMinor: 115000,
                        places: 7
                    }
                ]
            });
        });

        it('returns a single unit when it is enough', () => {
            // Arrange
            const groups = [group({ id: 'for-6', capacity: 6 })];

            // Act
            const { options } = combine(groups, 4);

            // Assert
            expect(options).toEqual([
                { items: [{ groupId: 'for-6', count: 1 }], totalMinor: 1000, places: 6 }
            ]);
        });
    });

    describe('capacity limits', () => {
        it('returns no options and the real maximum when the party does not fit', () => {
            // Arrange
            const groups = [
                group({ id: 'unit', capacity: 4, available: 3 }),
                group({ id: 'dorm', capacity: 6, available: 2, saleMode: 'BED' })
            ];

            // Act
            const tooMany = combine(groups, 25);
            const exact = combine(groups, 24);

            // Assert
            expect(tooMany).toEqual({ maxGuests: 24, options: [] });
            expect(exact.maxGuests).toBe(24);
            expect(exact.options).toHaveLength(1);
        });

        it('returns nothing for an empty list', () => {
            expect(combine([], 1)).toEqual({ maxGuests: 0, options: [] });
        });

        it('ignores groups without available units', () => {
            // Arrange
            const groups = [
                group({ id: 'busy', priceMinor: 1, available: 0 }),
                group({ id: 'free' })
            ];

            // Act
            const result = combine(groups, 2);

            // Assert
            expect(result.maxGuests).toBe(2);
            expect(result.options.map(({ items }) => items)).toEqual([
                [{ groupId: 'free', count: 1 }]
            ]);
        });
    });

    describe('input', () => {
        it.each([
            0,
            -1,
            101,
            2.5,
            Number.NaN,
            Number.POSITIVE_INFINITY
        ])('rejects %s guests with a RangeError', (guests) => {
            expect(() => combine([group({ id: 'a' })], guests)).toThrow(RangeError);
        });

        it.each([1, 100])('accepts %s guests', (guests) => {
            // Arrange
            const groups = [group({ id: 'a', capacity: 1, available: 100 })];

            // Act
            const { options } = combine(groups, guests);

            // Assert
            expect(options.map(({ places }) => places)).toEqual([guests]);
        });

        it.each([1, 0])('rejects another currency with %s units available', (available) => {
            // Arrange
            const groups = [group({ id: 'a' }), group({ id: 'b', currency: 'USD', available })];

            // Act + Assert
            expect(() => combine(groups, 2)).toThrow(/"b" is priced in USD, expected ARS/);
        });

        it('does not modify the input', () => {
            // Arrange: frozen, so any write throws, and unsorted by capacity
            const groups = Object.freeze([
                Object.freeze(group({ id: 'for-2', capacity: 2, available: 3 })),
                Object.freeze(group({ id: 'dorm', capacity: 6, saleMode: 'BED' })),
                Object.freeze(group({ id: 'for-4', capacity: 4, available: 2 }))
            ]);
            const before = structuredClone(groups);

            // Act
            combine(groups, 9);

            // Assert
            expect(groups).toEqual(before);
        });
    });

    describe('50 groups and 100 guests (AC-9.10)', () => {
        const mixed = Array.from({ length: 50 }, (_, i) =>
            group({
                id: `g${i}`,
                capacity: (i % 8) + 1,
                priceMinor: 1000 * ((i * 7) % 11) + 1000,
                available: 100,
                saleMode: i % 5 === 0 ? 'BED' : 'UNIT'
            })
        );
        // Worst case: every combination ties on price, places and pieces
        const tied = Array.from({ length: 50 }, (_, i) =>
            group({ id: `g${i}`, capacity: 1, available: 100 })
        );

        it.each([
            ['mixed groups', mixed],
            ['fully tied groups', tied]
        ])('takes under 50 ms and always gives the same result: %s', (_name, groups) => {
            // Arrange
            const expected = combine(groups, 100);
            const durations: number[] = [];

            // Act
            for (let run = 0; run < 15; run++) {
                const start = performance.now();
                const result = combine(groups, 100);
                durations.push(performance.now() - start);
                expect(result).toEqual(expected);
            }

            // Assert
            // The fastest run: a busy machine only adds time, it never removes it
            expect(expected.options).toHaveLength(3);
            expect(Math.min(...durations)).toBeLessThan(50);
        });
    });
});
