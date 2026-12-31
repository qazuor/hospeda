/**
 * HOS-55: the `family` search filter from the query string to the domain, and the
 * unit fields of a public list item.
 */
import { describe, expect, it } from 'vitest';
import {
    AccommodationPublicListItemSchema,
    AccommodationPublicSchema,
    AccommodationSearchHttpSchema,
    AccommodationSearchSchema,
    AccommodationUnitGroupSummarySchema,
    httpToDomainAccommodationSearch
} from '../../../src/entities/accommodation/index.js';

describe('family search filter', () => {
    it.each([
        ['SINGLE', 'SINGLE'],
        ['MULTI', 'MULTI'],
        [' multi ', 'MULTI']
    ])('reads ?family=%s, with the same trimming and case as type', (raw, expected) => {
        const parsed = AccommodationSearchHttpSchema.parse({ family: raw });

        const domain = httpToDomainAccommodationSearch(parsed);

        expect(domain.family).toBe(expected);
        expect(AccommodationSearchSchema.parse({ family: domain.family }).family).toBe(expected);
    });

    it('stays absent when it is not sent', () => {
        const domain = httpToDomainAccommodationSearch(AccommodationSearchHttpSchema.parse({}));

        expect(domain.family).toBeUndefined();
    });

    // COMPLEX and HOTEL are families of a listing, not values of this filter.
    it.each(['COMPLEX', 'HOTEL', 'ALL', ''])('rejects ?family=%s', (family) => {
        expect(AccommodationSearchHttpSchema.safeParse({ family }).success).toBe(false);
    });
});

describe('unit fields of a public list item', () => {
    it('a group summary keeps only name, price and sale mode', () => {
        const summary = AccommodationUnitGroupSummarySchema.parse({
            name: 'Cabaña para 4',
            price: 50_000,
            saleMode: 'UNIT',
            id: 'internal',
            plannedUnitCount: 9,
            storedCount: 2
        });

        expect(summary).toStrictEqual({ name: 'Cabaña para 4', price: 50_000, saleMode: 'UNIT' });
    });

    it('adds exactly six fields, which the shared public schema does not have', () => {
        const base = new Set(Object.keys(AccommodationPublicSchema.shape));
        const added = Object.keys(AccommodationPublicListItemSchema.shape).filter(
            (key) => !base.has(key)
        );

        expect(added.sort()).toEqual([
            'family',
            'fromPriceSaleMode',
            'matchedPlaces',
            'unitCount',
            'unitGroupSummaries',
            'unitNoun'
        ]);
    });
});
