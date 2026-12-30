/**
 * @file accommodation-results-href.test.ts
 * @description HOS-3158 round-trip: every key the accommodation AI search can emit
 * becomes a listing URL whose public query equals the request the AI turn meant.
 * The preview loader re-reads that URL through `readAccommodationListingQuery`, so
 * preview == first rows of the listing "Ver todos" opens.
 */

import type { AccommodationSearchHttp } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildAccommodationResultsHref } from '../../../src/lib/ai-search/accommodation-results-href';
import { readAccommodationListingQuery } from '../../../src/lib/listing/accommodation-listing-query';

const href = (params: AccommodationSearchHttp, locale = 'es'): string =>
    buildAccommodationResultsHref({ locale, params });

const read = (value: string) =>
    readAccommodationListingQuery({ url: new URL(value, 'https://hospeda.invalid') });

const searchOf = (value: string): URLSearchParams =>
    new URL(value, 'https://hospeda.invalid').searchParams;

const DEST = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const AMENITY_A = '11111111-1111-4111-8111-111111111111';
const AMENITY_B = '22222222-2222-4222-8222-222222222222';

describe('buildAccommodationResultsHref → readAccommodationListingQuery round-trip', () => {
    it('is the bare listing with no params and the listing default sort', () => {
        const value = href({});
        expect(value).toBe('/es/alojamientos/');
        expect(read(value).query).toMatchObject({
            page: 1,
            pageSize: 20,
            sortBy: 'isFeatured',
            sortOrder: 'desc',
            includeAmenities: true
        });
        expect(read(value).query.type).toBeUndefined();
        expect(read(value).query.destinationIds).toBeUndefined();
    });

    it('translates destinationId (singular) into destinationIds', () => {
        const value = href({ destinationId: DEST });
        expect(searchOf(value).get('destinationIds')).toBe(DEST);
        expect(searchOf(value).has('destinationId')).toBe(false);
        expect(read(value).query.destinationIds).toBe(DEST);
    });

    it.each([
        ['MULTI', 'solo'],
        ['SINGLE', 'sin']
    ] as const)('translates family %s into complejos=%s and back (HOS-55)', (family, value) => {
        const result = href({ family });
        expect(searchOf(result).get('complejos')).toBe(value);
        expect(searchOf(result).has('family')).toBe(false);
        expect(read(result).query.family).toBe(family);
    });

    it('keeps the nearby destinationIds array in canonical order', () => {
        const value = href({ destinationIds: [DEST, AMENITY_A] });
        expect(searchOf(value).get('destinationIds')).toBe([AMENITY_A, DEST].join(','));
        expect(read(value).query.destinationIds).toBe([AMENITY_A, DEST].join(','));
    });

    it('translates minGuests into adults (guests = adults + children, children default 0)', () => {
        const value = href({ minGuests: 4 });
        expect(searchOf(value).get('adults')).toBe('4');
        expect(searchOf(value).has('minGuests')).toBe(false);
        expect(read(value).query.minGuests).toBe(4);
    });

    it('forwards the newly allowlisted bounds and currency as-is', () => {
        const value = href({
            maxGuests: 6,
            maxBedrooms: 3,
            maxBathrooms: 2,
            maxRating: 4,
            currency: 'USD'
        });
        expect(read(value).query).toMatchObject({
            maxGuests: 6,
            maxBedrooms: 3,
            maxBathrooms: 2,
            maxRating: 4,
            currency: 'USD'
        });
    });

    it('writes the boolean amenity shortcuts as true only and drops false', () => {
        const value = href({ hasPool: true, hasWifi: true, allowsPets: false });
        const search = searchOf(value);
        expect(search.get('hasPool')).toBe('true');
        expect(search.get('hasWifi')).toBe('true');
        expect(search.has('allowsPets')).toBe(false);
        expect(read(value).query).toMatchObject({ hasPool: true, hasWifi: true });
    });

    it('round-trips the full fixture (prices raw pesos, dates YYYY-MM-DD, arrays canonical)', () => {
        const value = href({
            q: 'cabaña',
            type: 'CABIN',
            destinationId: DEST,
            latitude: -32.4,
            longitude: -58.2,
            radius: 5,
            minGuests: 4,
            maxGuests: 6,
            minBedrooms: 2,
            maxBedrooms: 3,
            minBathrooms: 1,
            maxBathrooms: 2,
            minPrice: 10000,
            maxPrice: 50000,
            currency: 'ARS',
            minRating: 3,
            maxRating: 5,
            hasPool: true,
            hasWifi: true,
            amenities: [AMENITY_B, AMENITY_A],
            features: [AMENITY_A],
            checkIn: new Date('2026-12-01T00:00:00.000Z'),
            checkOut: new Date('2026-12-05T00:00:00.000Z')
        });

        expect(read(value).query).toMatchObject({
            page: 1,
            pageSize: 20,
            q: 'cabaña',
            type: 'CABIN',
            destinationIds: DEST,
            minGuests: 4,
            maxGuests: 6,
            minBedrooms: 2,
            maxBedrooms: 3,
            minBathrooms: 1,
            maxBathrooms: 2,
            minPrice: 10000,
            maxPrice: 50000,
            currency: 'ARS',
            minRating: 3,
            maxRating: 5,
            hasPool: true,
            hasWifi: true,
            amenities: [AMENITY_A, AMENITY_B].join(','),
            features: AMENITY_A,
            latitude: -32.4,
            longitude: -58.2,
            radius: 5,
            checkIn: '2026-12-01',
            checkOut: '2026-12-05',
            sortBy: 'isFeatured',
            sortOrder: 'desc',
            includeAmenities: true
        });
    });

    it('never writes a sort param: the listing default sort decides', () => {
        const value = href({ q: 'cabaña' });
        expect(searchOf(value).has('sortBy')).toBe(false);
        expect(read(value).query.sortBy).toBe('isFeatured');
        expect(read(value).query.sortOrder).toBe('desc');
    });
});
