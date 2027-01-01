/**
 * HOS-55 (US-9): what the server hands to the unit finder.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AccommodationPublicUnitFields, PublicUnitGroup } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { SupportedLocale } from '../../../src/lib/i18n';
import { buildUnitFinderData, QUICK_AMENITY_SLUGS } from '../../../src/lib/units/unit-finder-data';
import { buildUnitGroupSection } from '../../../src/lib/units/unit-group-view';
import { complexUnits, hostelUnits, unitGroup } from '../../helpers/unit-listing';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const amenity = (n: number, slug: string): PublicUnitGroup['amenities'][number] => ({
    amenityId: id(n),
    slug,
    icon: null
});

function build(
    units: AccommodationPublicUnitFields | undefined,
    listingAmenities: readonly ReturnType<typeof amenity>[] = [],
    locale: SupportedLocale = 'es'
) {
    return buildUnitFinderData({
        accommodationId: 'listing',
        units,
        section: buildUnitGroupSection({ units, locale }),
        listingAmenities,
        locale
    });
}

describe('buildUnitFinderData', () => {
    it('is empty when there is nothing to choose', () => {
        expect(build(undefined)).toBeNull();
        expect(build(complexUnits({ unitGroups: [] }))).toBeNull();
        expect(build(complexUnits({ unitGroups: [unitGroup({ operativeCount: 1 })] }))).toBeNull();
    });

    it('asks a complex of one group for its people, without filters that change nothing', () => {
        const data = build(complexUnits({ unitGroups: [unitGroup()] }));

        expect(data?.groups).toHaveLength(1);
        expect(data?.amenities).toEqual([]);
    });

    it('sends prices in cents, the units in service and the word of the owner', () => {
        const data = build(
            complexUnits({
                unitGroups: [
                    unitGroup({ price: 70_000.55, operativeCount: 5 }),
                    unitGroup({ id: id(2) })
                ]
            })
        );

        expect(data?.groups[0]).toMatchObject({ priceMinor: 7_000_055, available: 5, capacity: 4 });
        expect(data).toMatchObject({
            currency: 'ARS',
            noun: { singular: 'cabaña', plural: 'cabañas', gender: 'feminine' },
            hasDorms: false
        });
        expect(build(hostelUnits())).toMatchObject({ hasDorms: true });
    });

    it('has no price for a group without one, or with one in another currency', () => {
        const data = build(
            complexUnits({
                unitGroups: [
                    unitGroup({ price: null }),
                    unitGroup({ id: id(2), price: 0 }),
                    unitGroup({ id: id(3) }),
                    unitGroup({
                        id: id(4),
                        price: 90,
                        currency: 'USD' as PublicUnitGroup['currency']
                    })
                ]
            })
        );

        expect(data?.currency).toBe('ARS');
        expect(data?.groups.map(({ priceMinor }) => priceMinor)).toEqual([
            null,
            null,
            7_000_000,
            null
        ]);
    });

    it('offers up to eight amenities of the units, never one of the whole place', () => {
        const many = Array.from({ length: 10 }, (_, index) => amenity(100 + index, `own_${index}`));
        const data = build(
            complexUnits({
                unitGroups: [
                    unitGroup({ amenities: [amenity(90, 'wifi'), ...many] }),
                    unitGroup({ id: id(2), amenities: [many[1] as (typeof many)[number]] })
                ]
            }),
            [amenity(90, 'wifi')]
        );

        expect(data?.amenities.map((entry) => entry.id)).toEqual(
            many.slice(0, 8).map(({ amenityId }) => amenityId)
        );
        expect(data?.groups[1]?.amenityIds).toEqual([id(101)]);
        // The rest can still arrive from a search.
        expect(data?.searchAmenities.map((entry) => entry.id)).toEqual([id(108), id(109)]);
    });

    it('resolves the toggles of the search by what each unit has', () => {
        const data = build(
            complexUnits({
                unitGroups: [
                    unitGroup({ amenities: [amenity(1, 'pool'), amenity(3, 'covered_parking')] }),
                    unitGroup({ id: id(2), amenities: [amenity(2, 'heated_pool')] })
                ]
            }),
            [amenity(90, 'wifi')]
        );

        expect(data?.quickAmenities).toEqual({ hasPool: 'hasPool', hasParking: id(3) });
        expect(data?.groups.map(({ amenityIds }) => amenityIds)).toEqual([
            [id(1), id(3), 'hasPool'],
            [id(2), 'hasPool']
        ]);
    });

    it('reads the toggles like the search of the API', () => {
        const source = readFileSync(
            resolve(
                import.meta.dirname,
                '../../../../api/src/routes/accommodation/public/quick-amenity-resolver.ts'
            ),
            'utf8'
        );
        const start = source.indexOf('const SLUG_GROUPS = {');
        const block = source.slice(start, source.indexOf('} as const', start));
        const groups = block
            .split('\n')
            .filter((line) => line.includes(': ['))
            .map((line) => [
                line.slice(0, line.indexOf(':')).trim(),
                line
                    .slice(line.indexOf('[') + 1, line.indexOf(']'))
                    .split(',')
                    .map((slug) => slug.trim().replaceAll("'", ''))
            ]);

        expect(Object.fromEntries(groups)).toEqual(QUICK_AMENITY_SLUGS);
    });

    it('marks a name that is not in the language of the page', () => {
        expect(build(complexUnits(), [], 'en')?.groups[0]).toMatchObject({
            name: 'Cabaña Coral',
            nameLang: 'es-AR'
        });
        expect(build(complexUnits())?.groups[0]).not.toHaveProperty('nameLang');
    });
});
