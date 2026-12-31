/**
 * HOS-55 (US-9): which units, alone or together, are enough for a party with some amenities.
 */

import { describe, expect, it } from 'vitest';
import {
    getMaxSelectableGuests,
    resolveUnitFinder,
    type UnitFinderGroup,
    type UnitFinderResult
} from '../../../src/lib/units/unit-finder-model';

function group(changes: Partial<UnitFinderGroup> & { readonly id: string }): UnitFinderGroup {
    return {
        name: changes.id,
        capacity: 4,
        priceMinor: 100_00,
        available: 1,
        saleMode: 'UNIT',
        amenityIds: [],
        ...changes
    };
}

const LOFT = group({ id: 'loft', capacity: 2, priceMinor: 70_000_00, available: 2 });
const FOUR = group({ id: 'four', priceMinor: 95_000_00, available: 2, amenityIds: ['grill'] });
const SIX = group({
    id: 'six',
    capacity: 6,
    priceMinor: 130_000_00,
    available: 2,
    amenityIds: ['grill', 'tub']
});
/** 2 x 2 + 2 x 4 + 2 x 6 = 24 places. */
const COMPLEX = [LOFT, FOUR, SIX];

const DORM = group({ id: 'dorm', capacity: 6, priceMinor: 15_000_00, saleMode: 'BED' });
const PRIVATE = group({ id: 'private', capacity: 2, priceMinor: 40_000_00 });

const find = (
    groups: readonly UnitFinderGroup[],
    guests: number | null,
    amenityIds: readonly string[] = []
): UnitFinderResult => resolveUnitFinder({ groups, guests, amenityIds });

function options(result: UnitFinderResult) {
    if (result.kind !== 'combine') throw new Error(`no combinations, got ${result.kind}`);
    return result.options;
}

describe('resolveUnitFinder', () => {
    it('shows every card in the order of the owner when nothing was asked', () => {
        expect(find([SIX, LOFT, FOUR], null)).toEqual({
            kind: 'all',
            cardIds: ['six', 'loft', 'four']
        });
    });

    it('shows only the units that are enough, without combinations (AC-9.1)', () => {
        expect(find(COMPLEX, 4)).toEqual({ kind: 'fit', cardIds: ['four', 'six'] });
    });

    it('sorts the ones that are enough by price, then by empty places, those without price last', () => {
        const noPrice = group({ id: 'none', priceMinor: null });
        const big = group({ id: 'big', capacity: 8, priceMinor: 95_000_00 });

        expect(find([noPrice, SIX, big, FOUR], 3).cardIds).toEqual(['four', 'big', 'six', 'none']);
    });

    it('compares a dorm by the beds the party would pay', () => {
        // Two beds are 30.000 and win over 40.000; four would be 60.000.
        expect(find([PRIVATE, DORM], 2).cardIds).toEqual(['dorm', 'private']);
        expect(find([{ ...PRIVATE, capacity: 4 }, DORM], 4).cardIds).toEqual(['private', 'dorm']);
    });

    it('suggests up to three combinations, cheapest first, and keeps every card (AC-9.2)', () => {
        const result = find(COMPLEX, 8);
        const found = options(result);

        expect(result.cardIds).toEqual(['loft', 'four', 'six']);
        expect(found).toHaveLength(3);
        expect(found[0]).toEqual({
            items: [{ groupId: 'four', count: 2 }],
            totalMinor: 190_000_00,
            places: 8,
            isCheapest: true
        });
        const totals = found.map(({ totalMinor }) => totalMinor ?? 0);
        expect(totals).toEqual([...totals].sort((a, b) => a - b));
        expect(found.map(({ isCheapest }) => isCheapest)).toEqual([true, false, false]);
    });

    it('says how many fit when the party is larger than the place (AC-9.6)', () => {
        expect(options(find(COMPLEX, 24))).toHaveLength(1);
        expect(find(COMPLEX, 25)).toEqual({
            kind: 'max',
            maxGuests: 24,
            cardIds: ['loft', 'four', 'six']
        });
        // Taking the filters off would not help, so the place is what it talks about.
        expect(find(COMPLEX, 25, ['tub'])).toMatchObject({ kind: 'max', maxGuests: 24 });
    });

    it('says when no group has all the amenities (AC-9.7)', () => {
        const pool = group({ id: 'pool', amenityIds: ['pool'] });

        expect(find([pool, SIX], 2, ['pool', 'tub'])).toEqual({ kind: 'noMatch', cardIds: [] });
    });

    it('filters before it looks for units or combinations (AC-9.8)', () => {
        expect(find(COMPLEX, null, ['grill'])).toEqual({ kind: 'fit', cardIds: ['four', 'six'] });
        expect(find(COMPLEX, 2, ['tub'])).toEqual({ kind: 'fit', cardIds: ['six'] });

        const result = find(COMPLEX, 8, ['tub']);
        expect(result.cardIds).toEqual(['six']);
        expect(options(result).map(({ items }) => items)).toEqual([[{ groupId: 'six', count: 2 }]]);
    });

    it('blames the filters when the party fits without them', () => {
        expect(find(COMPLEX, 13, ['tub'])).toEqual({ kind: 'noRoom', cardIds: ['six'] });
    });

    it('takes single beds of a dorm and charges only those (AC-9.9)', () => {
        const found = options(find([DORM, PRIVATE], 7));

        expect(found[0]).toEqual({
            items: [
                { groupId: 'dorm', count: 5 },
                { groupId: 'private', count: 1 }
            ],
            totalMinor: (5 * 15_000 + 40_000) * 100,
            places: 7,
            isCheapest: true
        });
    });

    it('does not combine for more than a hundred people (AC-9.14)', () => {
        const hotel = [group({ id: 'room', available: 50 })];

        expect(find(hotel, 100).kind).toBe('combine');
        expect(find(hotel, 150)).toEqual({ kind: 'max', maxGuests: 200, cardIds: ['room'] });
    });

    it('never makes up a total for a group without a price', () => {
        const noPrice = group({ id: 'none', priceMinor: null, available: 2 });

        // The priced ones are enough: the other is left out, and nothing claims to be the cheapest.
        const priced = options(find([FOUR, noPrice], 8));
        expect(priced.map(({ items }) => items)).toEqual([[{ groupId: 'four', count: 2 }]]);
        expect(priced[0]).toMatchObject({ totalMinor: 190_000_00, isCheapest: false });

        // They are not: the party does fit, but no total is shown.
        const mixed = options(find([FOUR, noPrice], 12));
        expect(mixed.length).toBeGreaterThan(0);
        for (const option of mixed) {
            expect(option).toMatchObject({ totalMinor: null, isCheapest: false });
        }
    });

    it('counts nothing for a group without capacity or units in service', () => {
        const unknown = group({ id: 'unknown', capacity: null, available: 5 });
        const closed = group({ id: 'closed', capacity: 10, available: 0 });

        expect(find([unknown, closed, FOUR], 9)).toMatchObject({ kind: 'max', maxGuests: 8 });
    });
});

describe('getMaxSelectableGuests', () => {
    it('goes one past the places, up to a hundred, and is zero without capacities', () => {
        expect(getMaxSelectableGuests({ groups: COMPLEX })).toBe(25);
        expect(getMaxSelectableGuests({ groups: [group({ id: 'a', available: 50 })] })).toBe(100);
        expect(getMaxSelectableGuests({ groups: [group({ id: 'a', capacity: null })] })).toBe(0);
    });
});
