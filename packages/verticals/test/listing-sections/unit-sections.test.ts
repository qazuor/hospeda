/**
 * HOS-55 U3.10: the two sections only a complex or hotel has.
 */
import { type AccommodationFamily, LISTING_SECTIONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { rehydrateEffectiveSet } from '../../src/effective-set-cache/snapshot';
import {
    resolveListingSectionPresence,
    resolveListingSections
} from '../../src/listing-sections/resolve-listing-sections';

const USER = '11111111-1111-4111-8111-111111111111';
const UNIT_SECTIONS = ['units', 'commonAreas'];
const COMMON_SECTIONS = [
    'basicInfo',
    'capacityPricing',
    'location',
    'amenities',
    'photos',
    'faqs',
    'contact',
    'seo',
    'calendar',
    'translations',
    'externalReputation'
];

function resolve(input: { readonly family?: AccommodationFamily } = {}) {
    const { sections } = resolveListingSections({
        vertical: 'accommodation',
        businessLines: [],
        effective: rehydrateEffectiveSet({
            version: 1,
            userId: USER,
            vertical: 'accommodation' as never,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: []
        }),
        userId: USER,
        ...input
    });
    return new Map([...sections].map(([id, { state }]) => [id, state]));
}

const absent = (input: { readonly family?: AccommodationFamily } = {}) =>
    resolveListingSectionPresence({
        vertical: 'accommodation',
        businessLines: [],
        requested: [...UNIT_SECTIONS, 'capacityPricing'],
        ...input
    });

describe('the sections of the units', () => {
    it('own no field of the listing', () => {
        const sections = LISTING_SECTIONS.accommodation.filter(({ id }) =>
            UNIT_SECTIONS.includes(id)
        );

        expect(sections.map(({ id, fields }) => [id, fields])).toEqual([
            ['units', []],
            ['commonAreas', []]
        ]);
    });

    it.each<AccommodationFamily>(['COMPLEX', 'HOTEL'])('a %s has them', (family) => {
        const states = resolve({ family });

        expect(UNIT_SECTIONS.map((id) => states.get(id))).toEqual(['available', 'available']);
        expect([...absent({ family }).values()]).toEqual([false, false, false]);
    });

    it.each([
        [{ family: 'SINGLE' as const }],
        [{}]
    ])('a common listing does not have them (%j)', (input) => {
        const states = resolve(input);

        expect(UNIT_SECTIONS.map((id) => states.get(id))).toEqual(['absent', 'absent']);
        expect([...absent(input)]).toEqual([
            ['units', true],
            ['commonAreas', true],
            ['capacityPricing', false]
        ]);
    });

    it('every other section answers the same in the three families', () => {
        const others = (family?: AccommodationFamily) =>
            [...resolve({ family })].filter(([id]) => !UNIT_SECTIONS.includes(id));

        expect(others()).toEqual(
            COMMON_SECTIONS.map((id) => [id, id === 'calendar' ? 'locked' : 'available'])
        );
        expect(others('SINGLE')).toEqual(others());
        expect(others('COMPLEX')).toEqual(others());
        expect(others('HOTEL')).toEqual(others());
    });
});
