/**
 * @file listing-empty-state-filters.test.ts
 * @description Regression tests for listing empty-state filter detection.
 */

import { describe, expect, it } from 'vitest';

import {
    hasActiveAccommodationEmptyStateFilters,
    hasActiveExperienceListingFilters,
    hasActiveVenueListingFilters,
    normalizeActiveDestinationAttractionIds
} from '@/lib/listing-empty-state-filters';

describe('hasActiveVenueListingFilters', () => {
    it('returns false for the bare listing', () => {
        expect(
            hasActiveVenueListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                priceRange: undefined,
                isFeatured: undefined,
                minRating: undefined,
                amenities: undefined,
                features: undefined
            })
        ).toBe(false);
    });

    it.each([
        { q: 'parrilla' },
        { destinationId: 'dest-1' },
        { type: 'RESTAURANT' },
        { priceRange: 'MID' },
        { isFeatured: true },
        { minRating: 4 },
        // HOS-1787 leaf 6.10: the amenities group narrows results like any other.
        { amenities: '11111111-1111-4111-8111-111111111111' },
        { amenities: 'id-a,id-b' },
        // HOS-1054: the apto filter narrows results like any other, so an empty
        // grid reached with only an apto selected must say "nothing matched your
        // filters", not "there are no restaurants published yet".
        { features: '11111111-1111-4111-8111-111111111111' },
        { features: 'id-a,id-b' }
    ])('returns true when a real venue filter is active: %o', (filters) => {
        expect(
            hasActiveVenueListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                priceRange: undefined,
                isFeatured: undefined,
                minRating: undefined,
                amenities: undefined,
                features: undefined,
                ...filters
            })
        ).toBe(true);
    });

    it.each([
        '',
        ',',
        ' , '
    ])('treats an empty features param (%p) as no filter at all', (features) => {
        // A stray `?features=` is a malformed URL, not a request the visitor
        // made — reporting it as an active filter would blame them for an
        // empty catalog.
        expect(
            hasActiveVenueListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                priceRange: undefined,
                isFeatured: undefined,
                minRating: undefined,
                amenities: undefined,
                features
            })
        ).toBe(false);
    });

    it.each([
        '',
        ',',
        ' , '
    ])('treats an empty amenities param (%p) as no filter at all', (amenities) => {
        expect(
            hasActiveVenueListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                priceRange: undefined,
                isFeatured: undefined,
                minRating: undefined,
                amenities,
                features: undefined
            })
        ).toBe(false);
    });
});

describe('hasActiveExperienceListingFilters', () => {
    it('returns false for the bare listing', () => {
        expect(
            hasActiveExperienceListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                isFeatured: undefined,
                minRating: undefined
            })
        ).toBe(false);
    });

    it.each([
        { q: 'kayak' },
        { destinationId: 'dest-1' },
        { type: 'KAYAK_RENTAL' },
        { isFeatured: true },
        { minRating: 5 },
        { minPrice: 0 },
        { maxPrice: 20000 },
        { includeNoPrice: false }
    ])('returns true when a real experience filter is active: %o', (filters) => {
        expect(
            hasActiveExperienceListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                isFeatured: undefined,
                minRating: undefined,
                ...filters
            })
        ).toBe(true);
    });
});

describe('hasActiveExperienceListingFilters (price, HOS-3052)', () => {
    it('does not treat includeNoPrice=true as a narrowing filter', () => {
        expect(
            hasActiveExperienceListingFilters({
                q: undefined,
                destinationId: undefined,
                type: undefined,
                isFeatured: undefined,
                minRating: undefined,
                includeNoPrice: true
            })
        ).toBe(false);
    });
});

describe('hasActiveAccommodationEmptyStateFilters', () => {
    it('returns false for the bare listing and sort-only state', () => {
        expect(
            hasActiveAccommodationEmptyStateFilters({
                q: undefined,
                types: [],
                legacyType: undefined,
                destinationIds: undefined,
                minPrice: undefined,
                maxPrice: undefined,
                hasWifi: undefined,
                hasPool: undefined,
                hasParking: undefined,
                allowsPets: undefined,
                isFeatured: undefined,
                minBedrooms: undefined,
                minBathrooms: undefined,
                minRating: undefined,
                amenitiesParam: undefined,
                featuresParam: undefined,
                includeNoPrice: undefined,
                includeNoReviews: undefined,
                hasGeoRadius: false,
                hasAvailabilityFilter: false,
                adults: undefined,
                childrenCount: undefined
            })
        ).toBe(false);
    });

    it.each([
        { q: 'hotel' },
        { types: ['HOTEL'] },
        { legacyType: 'HOTEL' },
        { family: 'MULTI' },
        { destinationIds: 'dest-1' },
        { minPrice: 5000 },
        { maxPrice: 10000 },
        { hasWifi: true },
        { hasPool: true },
        { hasParking: true },
        { allowsPets: true },
        { isFeatured: true },
        { minBedrooms: 2 },
        { minBathrooms: 1 },
        { minRating: 4 },
        { amenitiesParam: 'wifi' },
        { featuresParam: 'pool' },
        { includeNoPrice: false },
        { includeNoReviews: false },
        { hasGeoRadius: true },
        { hasAvailabilityFilter: true },
        { adults: 2 },
        { childrenCount: 1 }
    ])('returns true when a real accommodation filter is active: %o', (filters) => {
        expect(
            hasActiveAccommodationEmptyStateFilters({
                q: undefined,
                types: [],
                legacyType: undefined,
                destinationIds: undefined,
                minPrice: undefined,
                maxPrice: undefined,
                hasWifi: undefined,
                hasPool: undefined,
                hasParking: undefined,
                allowsPets: undefined,
                isFeatured: undefined,
                minBedrooms: undefined,
                minBathrooms: undefined,
                minRating: undefined,
                amenitiesParam: undefined,
                featuresParam: undefined,
                includeNoPrice: undefined,
                includeNoReviews: undefined,
                hasGeoRadius: false,
                hasAvailabilityFilter: false,
                adults: undefined,
                childrenCount: undefined,
                ...filters
            })
        ).toBe(true);
    });

    it('does not count children=0 alone as an active accommodation filter', () => {
        expect(
            hasActiveAccommodationEmptyStateFilters({
                q: undefined,
                types: [],
                legacyType: undefined,
                destinationIds: undefined,
                minPrice: undefined,
                maxPrice: undefined,
                hasWifi: undefined,
                hasPool: undefined,
                hasParking: undefined,
                allowsPets: undefined,
                isFeatured: undefined,
                minBedrooms: undefined,
                minBathrooms: undefined,
                minRating: undefined,
                amenitiesParam: undefined,
                featuresParam: undefined,
                includeNoPrice: undefined,
                includeNoReviews: undefined,
                hasGeoRadius: false,
                hasAvailabilityFilter: false,
                adults: undefined,
                childrenCount: 0
            })
        ).toBe(false);
    });
});

describe('normalizeActiveDestinationAttractionIds', () => {
    it('drops invalid ids, trims whitespace, and de-duplicates', () => {
        expect(
            normalizeActiveDestinationAttractionIds({
                rawValue: ' beach ,invalid,termas,beach ',
                validIds: ['beach', 'termas', 'rio']
            })
        ).toEqual(['beach', 'termas']);
    });

    it('returns an empty array for an empty or fully invalid value', () => {
        expect(
            normalizeActiveDestinationAttractionIds({
                rawValue: 'invalid,other',
                validIds: ['beach']
            })
        ).toEqual([]);
    });
});
