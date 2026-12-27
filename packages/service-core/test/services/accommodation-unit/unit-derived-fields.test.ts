/** What a complex or hotel shows from its units: price, capacity and rooms (HOS-4478). */
import { PriceCurrencyEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    computeUnitDerivedFields,
    type DerivedFieldsGroup,
    type DerivedFieldsUnit,
    isOperativeUnit
} from '../../../src/services/accommodation-unit/unit-derived-fields';

const unit = (overrides: Partial<DerivedFieldsUnit> = {}): DerivedFieldsUnit => ({
    status: 'PUBLISHED',
    outOfService: false,
    deletedAt: null,
    ...overrides
});

const group = (overrides: Partial<DerivedFieldsGroup> = {}): DerivedFieldsGroup => ({
    name: 'Cabaña para 4',
    priceMinor: 5_000_000,
    currency: PriceCurrencyEnum.ARS,
    capacity: 4,
    bedrooms: 2,
    bathrooms: 1,
    beds: [],
    deletedAt: null,
    units: [unit()],
    ...overrides
});

describe('isOperativeUnit', () => {
    it.each([
        ['published and in service', {}, true],
        ['draft', { status: 'DRAFT' }, false],
        ['stored', { status: 'STORED' }, false],
        ['out of service', { outOfService: true }, false],
        ['deleted', { deletedAt: new Date() }, false]
    ] as const)('%s', (_case, overrides, expected) => {
        expect(isOperativeUnit(unit(overrides))).toBe(expected);
    });
});

describe('computeUnitDerivedFields on a published listing', () => {
    const compute = (groups: readonly DerivedFieldsGroup[]) =>
        computeUnitDerivedFields({ groups, isPublished: true });

    it('shows the cheapest group in pesos, with nothing but price and currency', () => {
        const { price } = compute([
            group({ priceMinor: 8_000_000 }),
            group({ priceMinor: 4_500_050 }),
            group({ priceMinor: 6_000_000 })
        ]);
        expect(price).toEqual({ price: 45_000.5, currency: 'ARS' });
    });

    it('skips the cheapest group while its only unit is out of service (AC-5.5)', () => {
        const { price } = compute([
            group({ priceMinor: 3_000_000, units: [unit({ outOfService: true })] }),
            group({ priceMinor: 5_000_000 })
        ]);
        expect(price?.price).toBe(50_000);
    });

    it('counts a group while one of its units is operative', () => {
        const { price } = compute([
            group({ priceMinor: 3_000_000, units: [unit({ outOfService: true }), unit()] }),
            group({ priceMinor: 5_000_000 })
        ]);
        expect(price?.price).toBe(30_000);
    });

    it('takes the largest of each value from any group, never the sum', () => {
        const { extraInfo } = compute([
            group({ capacity: 6, bedrooms: 1, bathrooms: 1, units: [unit(), unit(), unit()] }),
            group({ capacity: 2, bedrooms: 3, bathrooms: 2 })
        ]);
        expect(extraInfo).toEqual({ capacity: 6, bedrooms: 3, bathrooms: 2 });
    });

    it('counts the beds of the group that has the most', () => {
        const { extraInfo } = compute([
            group({
                beds: [
                    { kind: 'DOUBLE', count: 1 },
                    { kind: 'SINGLE', count: 3 }
                ]
            }),
            group({ beds: [{ kind: 'BUNK', count: 3 }] })
        ]);
        expect(extraInfo.beds).toBe(4);
    });

    it('keeps zero bedrooms and bathrooms, and leaves unlisted beds out', () => {
        const { extraInfo } = compute([group({ bedrooms: 0, bathrooms: 0 })]);
        expect(extraInfo).toEqual({ capacity: 4, bedrooms: 0, bathrooms: 0 });
    });

    it.each([
        ['no group', []],
        ['only drafts', [group({ units: [unit({ status: 'DRAFT' })] })]],
        ['a group with no unit', [group({ units: [] })]],
        ['a deleted group', [group({ deletedAt: new Date() })]]
    ])('has nothing to show with %s', (_case, groups) => {
        expect(compute(groups)).toEqual({ price: null, extraInfo: {} });
    });
});

describe('computeUnitDerivedFields on a listing that is not published', () => {
    const compute = (groups: readonly DerivedFieldsGroup[]) =>
        computeUnitDerivedFields({ groups, isPublished: false });

    it('counts a complete group whatever the state of its units', () => {
        const draft = group({ units: [unit({ status: 'DRAFT', outOfService: true })] });
        expect(compute([draft])).toEqual({
            price: { price: 50_000, currency: 'ARS' },
            extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 1 }
        });
    });

    it.each([
        ['price', { priceMinor: null }],
        ['capacity', { capacity: null }],
        ['bedrooms', { bedrooms: null }],
        ['bathrooms', { bathrooms: null }],
        ['live units', { units: [unit({ deletedAt: new Date() })] }]
    ])('leaves out a group without %s', (_case, missing) => {
        const incomplete = group({
            priceMinor: 1_000_000,
            capacity: 9,
            bedrooms: 9,
            bathrooms: 9,
            ...missing
        });
        expect(compute([incomplete, group()])).toEqual(compute([group()]));
    });
});
