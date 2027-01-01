/**
 * HOS-55 (AC-9.11): what a search carries to the page of a complex in the fragment.
 */

import { describe, expect, it } from 'vitest';
import { parseAccommodationListingFilters } from '../../../src/lib/accommodation-listing-filters/parse-listing-filters';
import {
    buildUnitSearchFragment,
    encodeUnitSearch,
    parseUnitSearch,
    type UnitSearch
} from '../../../src/lib/units/search-carryover';

const TODAY = '2027-01-01';
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

const FULL: UnitSearch = {
    guests: 8,
    limits: {
        minPrice: 1000.5,
        maxPrice: 80_000,
        maxGuests: 6,
        minBedrooms: 1,
        maxBedrooms: 3,
        minBathrooms: 0,
        maxBathrooms: 2
    },
    currency: 'ARS',
    amenityIds: [A, B, 'hasPool'],
    stay: { checkIn: '2027-01-10', checkOut: '2027-01-14' }
};

const read = (query: string) => parseUnitSearch({ hash: `#unidades?${query}`, today: TODAY });
const fromListing = (query: string): string | undefined =>
    buildUnitSearchFragment({
        query: parseAccommodationListingFilters({ searchParams: new URLSearchParams(query) })
            .apiQuery
    });

describe('the fragment', () => {
    it('comes back as it left', () => {
        const hash = `#${encodeUnitSearch({ search: FULL })}`;
        expect(parseUnitSearch({ hash, today: TODAY })).toEqual(FULL);
    });

    it('carries from 1 to 100 people, and more', () => {
        const parties = [...Array.from({ length: 100 }, (_, index) => index + 1), 150];
        for (const guests of parties) {
            const search = { guests, limits: {}, amenityIds: [], stay: null };
            const hash = `#${encodeUnitSearch({ search })}`;
            expect(parseUnitSearch({ hash, today: TODAY })).toEqual(search);
        }
    });

    it.each([
        '',
        '#contact',
        '#unidades',
        '#unidades?',
        '#unidades?foo=1',
        '#unidades?%E0%A4%A',
        '#otra?minGuests=8'
    ])('has nothing to say in %j', (hash) => {
        expect(parseUnitSearch({ hash, today: TODAY })).toBeNull();
    });

    it.each([
        'minGuests=0',
        'minGuests=-8',
        'minGuests=2.5',
        'minGuests=1e3',
        'minGuests=<img src=x>',
        'maxPrice=-1',
        'maxPrice=NaN',
        'minBedrooms=dos',
        'currency=ARS',
        'amenities=wifi,<script>',
        'hasPool=1'
    ])('ignores %s', (query) => {
        expect(read(query)).toBeNull();
    });

    it('keeps the rest when one value is wrong', () => {
        expect(read(`minGuests=8&maxPrice=x&amenities=${A},nope,${A}`)).toEqual({
            guests: 8,
            limits: {},
            amenityIds: [A],
            stay: null
        });
    });

    it.each([
        ['one alone', 'checkIn=2027-01-10'],
        ['the same day', 'checkIn=2027-01-10&checkOut=2027-01-10'],
        ['inverted', 'checkIn=2027-01-14&checkOut=2027-01-10'],
        ['past', 'checkIn=2026-12-31&checkOut=2027-01-10'],
        ['a day that does not exist', 'checkIn=2027-02-30&checkOut=2027-03-04'],
        ['another format', 'checkIn=10/01/2027&checkOut=14/01/2027']
    ])('ignores dates: %s', (_, query) => {
        expect(read(query)).toBeNull();
    });

    it('accepts a stay that starts today', () => {
        expect(read('checkIn=2027-01-01&checkOut=2027-01-02')?.stay).toEqual({
            checkIn: '2027-01-01',
            checkOut: '2027-01-02'
        });
    });
});

describe('the fragment of a result card', () => {
    it('carries what the search asks of the units, with its names', () => {
        const fragment = fromListing(
            `adults=6&children=2&maxPrice=80000&currency=ARS&minBedrooms=2&amenities=${A},${B}` +
                '&hasPool=true&checkIn=2027-01-10&checkOut=2027-01-14'
        );

        expect(decodeURIComponent(fragment ?? '')).toBe(
            `unidades?minGuests=8&maxPrice=80000&minBedrooms=2&currency=ARS&amenities=${A},${B}` +
                '&hasPool=true&checkIn=2027-01-10&checkOut=2027-01-14'
        );
    });

    it.each([
        '',
        'q=colon&types=CABIN&minRating=4&allowsPets=true&features=x',
        'adults=x&minPrice=abc&checkIn=2027-01-10'
    ])('does not exist for %j', (query) => {
        expect(fromListing(query)).toBeUndefined();
    });
});
