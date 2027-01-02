/**
 * HOS-55 U9.7: the structured data of a listing with units informs its price range and its real
 * number of units (AC-8.12); the one of a common listing does not change.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PublicUnitGroup } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildLodgingNumberOfRooms,
    buildLodgingPriceRange,
    type LodgingPriceInput,
    resolveLodgingPrice
} from '@/lib/seo/lodging-jsonld';
import { buildUnitPageFacts } from '@/lib/units/unit-page-facts';
import { complexUnits, DORM, hostelUnits, unitGroup } from '../../helpers/unit-listing';

type Units = Parameters<typeof resolveLodgingPrice>[0]['units'];

const USD = 'USD' as PublicUnitGroup['currency'];

/** The two values the page hands to `LodgingBusinessJsonLd`. */
function fields(units: Units, price?: LodgingPriceInput | null, bedrooms?: number) {
    return {
        priceRange: buildLodgingPriceRange({ price: resolveLodgingPrice({ units, price }) }),
        numberOfRooms: buildLodgingNumberOfRooms({ units, bedrooms })
    };
}

/** The derived columns the listing itself carries, which must not reach a complex's data. */
const DERIVED: LodgingPriceInput = { price: 999, currency: 'ARS', priceFrom: 1, priceTo: 2 };

describe('a common listing', () => {
    it.each([
        [{ price: 15000, currency: 'ARS' }, 2, '{"priceRange":"ARS 15000","numberOfRooms":2}'],
        [{ price: 8000, currency: null }, 0, '{"priceRange":"ARS 8000","numberOfRooms":0}'],
        [
            { price: 10, currency: 'usd', priceFrom: 42, priceTo: 60 },
            3,
            '{"priceRange":"USD 42-60","numberOfRooms":3}'
        ],
        [{ price: null, currency: 'ARS' }, undefined, '{}'],
        [null, undefined, '{}']
    ])('is byte for byte the same for %j', (price, bedrooms, expected) => {
        expect(JSON.stringify(fields(undefined, price, bedrooms))).toBe(expected);
    });
});

describe('a listing with units', () => {
    it('gives the range of the group prices and the real number of units', () => {
        expect(fields(complexUnits(), DERIVED, 5)).toEqual({
            priceRange: 'ARS 50000-70000',
            numberOfRooms: 8
        });
    });

    it('counts a dorm as one room and never its beds', () => {
        const units = hostelUnits();

        expect(fields(units).numberOfRooms).toBe(4);
        expect(fields(units).priceRange).toBe('ARS 15000-70000');
    });

    it('gives one amount when every group costs the same', () => {
        const units = complexUnits({ unitGroups: [unitGroup(), unitGroup({ price: 70_000 })] });

        expect(fields(units).priceRange).toBe('ARS 70000');
    });

    it('leaves out the groups without a price', () => {
        const units = complexUnits({
            unitGroups: [unitGroup({ price: null }), unitGroup({ price: 0 }), DORM]
        });

        expect(fields(units, DERIVED).priceRange).toBe('ARS 15000');
    });

    it('does not mix currencies: the range is in the one of the "From" price', () => {
        const units = complexUnits({
            unitGroups: [
                unitGroup({ price: 70_000 }),
                unitGroup({ price: 90, currency: USD }),
                unitGroup({ price: 120, currency: USD })
            ]
        });

        expect(fields(units).priceRange).toBe('USD 90-120');
    });

    it('invents nothing without prices or units', () => {
        const noPrice = complexUnits({ unitGroups: [unitGroup({ price: null })] });

        expect(fields(noPrice, DERIVED, 5)).toEqual({ priceRange: undefined, numberOfRooms: 6 });
        expect(fields(complexUnits({ unitGroups: [] }), DERIVED, 5)).toEqual({
            priceRange: undefined,
            numberOfRooms: undefined
        });
    });

    it('starts the range at the "From" price the page shows', () => {
        const units = hostelUnits();
        const facts = buildUnitPageFacts({
            units,
            type: 'HOSTEL',
            amenitySlugs: [],
            policies: {},
            locale: 'es'
        });

        expect(resolveLodgingPrice({ units })?.priceFrom).toBe(facts?.price.amount);
    });
});

describe('the detail page', () => {
    const page = readFileSync(
        resolve(__dirname, '../../../src/pages/[lang]/alojamientos/[slug].astro'),
        'utf8'
    );

    it('feeds both values from the units of the listing', () => {
        expect(page).toMatch(
            /buildLodgingNumberOfRooms\(\{\s*units: accommodation\.units,\s*bedrooms: accommodation\.extraInfo\?\.bedrooms\s*\}\)/
        );
        expect(page).toMatch(
            /resolveLodgingPrice\(\{\s*units: accommodation\.units,\s*price: accommodation\.price\s*\}\)/
        );
    });
});
