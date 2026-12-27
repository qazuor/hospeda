/**
 * HOS-55 U4.1 (HOS-4482): what a unit of a complex or hotel needs before it can be published.
 */
import { describe, expect, it } from 'vitest';
import { hasReadyUnit, resolveUnitGroupMissing } from '../../../src/services/accommodation-unit';

const COMPLETE = {
    id: 'group-1',
    name: 'Cabaña para 4',
    priceMinor: 4_500_000,
    capacity: 4,
    bedrooms: 2,
    bathrooms: 1
};
const missing = (changes: Partial<typeof COMPLETE> | Record<string, null>, photo = true) =>
    resolveUnitGroupMissing({
        group: { ...COMPLETE, ...changes } as typeof COMPLETE,
        hasVisiblePhoto: photo
    });

describe('resolveUnitGroupMissing', () => {
    it('asks for nothing when everything is there', () => {
        expect(missing({})).toEqual([]);
    });

    it.each([
        ['name', { name: '  ' }],
        ['price', { priceMinor: null }],
        ['capacity', { capacity: null }],
        ['bedrooms', { bedrooms: null }],
        ['bathrooms', { bathrooms: null }]
    ])('names %s alone when only that is missing', (id, changes) => {
        expect(missing(changes as Record<string, null>)).toEqual([id]);
    });

    it('names the photo when there is none that can be shown', () => {
        expect(missing({}, false)).toEqual(['photo']);
    });

    it('takes zero bedrooms as an answer: a studio', () => {
        expect(missing({ bedrooms: 0 })).toEqual([]);
    });

    it('names everything at once', () => {
        const nothing = { priceMinor: null, capacity: null, bedrooms: null, bathrooms: null };

        expect(missing({ ...nothing, name: '' } as never, false)).toEqual([
            'name',
            'price',
            'capacity',
            'bedrooms',
            'bathrooms',
            'photo'
        ]);
    });
});

describe('hasReadyUnit', () => {
    const group = { ...COMPLETE, hasVisiblePhoto: true };
    const unit = { unitGroupId: group.id, outOfService: false };

    it('needs one unit in service whose group is complete', () => {
        expect(hasReadyUnit({ units: [unit], groups: [group] })).toBe(true);
    });

    it.each([
        ['there are no units', [], [group]],
        ['the only unit is out of service', [{ ...unit, outOfService: true }], [group]],
        ['its group has no photo', [unit], [{ ...group, hasVisiblePhoto: false }]],
        ['the complete group is another one', [unit], [{ ...group, id: 'group-2' }]]
    ])('answers no when %s', (_case, units, groups) => {
        expect(hasReadyUnit({ units, groups })).toBe(false);
    });
});
