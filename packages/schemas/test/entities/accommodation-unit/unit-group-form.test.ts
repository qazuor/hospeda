/**
 * How a form of a unit group reads what was typed (HOS-55, U7.6 and U13.3). The web editor and the
 * admin panel share it.
 */
import { describe, expect, it } from 'vitest';
import type {
    OwnerListedUnitGroup,
    OwnerUnitGroup
} from '../../../src/entities/accommodation-unit/index.js';
import {
    buildUnitGroupCreateRequest,
    buildUnitGroupUpdateRequest,
    findCreatedUnitGroup,
    findFieldsToReview,
    findUnclearFormNumbers,
    holdsUnitGroupData,
    isSameUnitGroupForm,
    isUnclearFormNumber,
    NEW_UNIT_GROUP_VALUES,
    parseFormNumber,
    resolveUnitNoun,
    toUnitGroupFormValues,
    UNIT_GROUP_TEXT_LIMITS
} from '../../../src/entities/accommodation-unit/unit-group-form.js';
import { PriceCurrencyEnum } from '../../../src/enums/index.js';

describe('parseFormNumber', () => {
    it.each([
        ['es', '', null],
        ['es', '   ', null],
        ['es', '15.000', 15_000],
        ['es', '1.234.567,89', 1_234_567.89],
        ['es', '15000,5', 15_000.5],
        ['es', '15000.50', 15_000.5],
        ['es', '0,5', 0.5],
        ['es', '1.234.567', 1_234_567],
        ['es', '-5', -5],
        ['pt', '15.000', 15_000],
        ['en', '15,000.50', 15_000.5],
        ['en', '15.5', 15.5],
        ['pt', '15000,50', 15_000.5],
        ['es', '15.00.0', Number.NaN],
        ['es', '15,000,00', Number.NaN],
        ['es', '$ 15', Number.NaN],
        ['es', '1e3', Number.NaN]
    ] as const)('%s "%s"', (locale, text, expected) => {
        expect(parseFormNumber({ text, locale })).toBe(expected);
    });

    // A thousand times less, or more: nobody can tell which one the owner meant.
    it.each([
        ['es', '15,000'],
        ['es', '70,000'],
        ['es', '10,999'],
        ['es', '0.500'],
        ['es', '15000.500'],
        ['es', '15.0000'],
        ['es', '15,000.50'],
        ['es', '1,234,567'],
        ['pt', '15,000'],
        ['pt', '15,000.50'],
        ['en', '15.000'],
        ['en', '15.000,50'],
        ['en', '1.234.567']
    ] as const)('does not guess in %s what "%s" is', (locale, text) => {
        expect(parseFormNumber({ text, locale })).toBeNaN();
        expect(isUnclearFormNumber({ text, locale })).toBe(true);
    });

    it.each(['', '15.000', '15000,50', 'quince mil'])('has no doubt about "%s"', (text) => {
        expect(isUnclearFormNumber({ text, locale: 'es' })).toBe(false);
    });
});

it('takes the longest texts from the API', () => {
    expect(UNIT_GROUP_TEXT_LIMITS).toEqual({ name: 80, description: 1000 });
});

it('never sends a price nobody can read', () => {
    const values = { ...NEW_UNIT_GROUP_VALUES, name: 'Cabin', price: '15,000' };
    const request = buildUnitGroupCreateRequest({
        values,
        currency: PriceCurrencyEnum.ARS,
        locale: 'es'
    });

    expect(request.ok).toBe(false);
    expect(findUnclearFormNumbers({ values, locale: 'es' })).toEqual(['price']);
});

it('asks to review only the filled numbers that were typed for the other way of selling', () => {
    const values = {
        ...NEW_UNIT_GROUP_VALUES,
        saleMode: 'BED',
        price: '100',
        capacity: ' '
    } as const;

    expect(findFieldsToReview({ values, typedFor: { price: 'UNIT', capacity: 'UNIT' } })).toEqual([
        'price'
    ]);
    expect(findFieldsToReview({ values, typedFor: { price: 'BED', capacity: 'UNIT' } })).toEqual(
        []
    );
});

it('calls the units of a hotel rooms, whatever word it kept', () => {
    expect(resolveUnitNoun({ family: 'HOTEL', unitNoun: 'CABIN' })).toBe('ROOM');
    expect(resolveUnitNoun({ family: 'COMPLEX', unitNoun: 'CABIN' })).toBe('CABIN');
});

describe('findCreatedUnitGroup', () => {
    const request = buildUnitGroupCreateRequest({
        values: { ...NEW_UNIT_GROUP_VALUES, name: 'Loft', unitCount: '2' },
        currency: PriceCurrencyEnum.ARS,
        locale: 'es'
    });
    if (!request.ok) throw new Error('The form must be valid');
    const { unitCount: _unitCount, ...data } = request.body;
    const made = { ...data, id: 'new', units: [{}, {}] } as unknown as OwnerListedUnitGroup;
    const find = (group: OwnerListedUnitGroup, knownGroupIds: readonly string[] = ['old']) =>
        findCreatedUnitGroup({ groups: [group], knownGroupIds, requests: [request.body] });

    it('finds the new group that holds what was asked for', () => {
        expect(find(made)).toBe(made);
    });

    it.each([
        ['was there before', made, ['new']],
        ['has another name', { ...made, name: 'Other' }, []],
        ['has other amenities', { ...made, amenityIds: ['wifi'] }, []],
        ['has another amount of units', { ...made, units: made.units.slice(1) }, []]
    ])('skips one that %s', (_name, group, known) => {
        expect(find(group, known)).toBeUndefined();
    });
});

describe('the amenities of the group', () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const [grill, tv, wifi] = [id(1), id(2), id(3)] as const;
    const group: OwnerUnitGroup = {
        id: id(9),
        name: 'Coral',
        description: null,
        saleMode: 'UNIT',
        bathroomKind: 'PRIVATE',
        price: null,
        currency: PriceCurrencyEnum.ARS,
        capacity: null,
        bedrooms: null,
        bathrooms: null,
        beds: [],
        areaM2: null,
        sortOrder: 0,
        version: 4,
        amenityIds: [grill, wifi]
    };
    const saved = toUnitGroupFormValues({ group, locale: 'es' });
    const patch = (amenityIds: readonly string[], sharedAmenityIds: readonly string[] = []) => {
        const request = buildUnitGroupUpdateRequest({
            values: { ...saved, amenityIds },
            group,
            locale: 'es',
            sharedAmenityIds
        });
        return request.ok ? request.body : request.issues;
    };

    it('are the same in any order', () => {
        const values = { ...saved, amenityIds: [wifi, grill] };

        expect(isSameUnitGroupForm({ values, saved })).toBe(true);
        expect(patch(values.amenityIds)).toEqual({ version: 4 });
        expect(holdsUnitGroupData({ group, sent: { amenityIds: [wifi, grill] } })).toBe(true);
        expect(holdsUnitGroupData({ group, sent: { amenityIds: [grill] } })).toBe(false);
    });

    it('are sent whole when one changes, also when none is left', () => {
        expect(patch([tv, wifi, grill])).toEqual({ version: 4, amenityIds: [grill, tv, wifi] });
        expect(patch([])).toEqual({ version: 4, amenityIds: [] });
    });

    it('that became of the whole listing stay until another one changes', () => {
        expect(patch([grill, wifi], [wifi])).toEqual({ version: 4 });
        expect(patch([grill, wifi, tv], [wifi])).toEqual({ version: 4, amenityIds: [grill, tv] });
    });

    it('of the whole listing are never sent in a new group', () => {
        const request = buildUnitGroupCreateRequest({
            values: { ...NEW_UNIT_GROUP_VALUES, name: 'Loft', amenityIds: [wifi, tv] },
            currency: PriceCurrencyEnum.ARS,
            locale: 'es',
            sharedAmenityIds: [wifi]
        });

        expect(request.ok && request.body.amenityIds).toEqual([tv]);
    });
});
