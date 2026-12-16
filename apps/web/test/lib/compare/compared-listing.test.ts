/**
 * @file compared-listing.test.ts
 * @description The venue and experience comparison view models (HOS-3128).
 */

import { describe, expect, it } from 'vitest';
import {
    bestIdsBy,
    toComparedExperience,
    toComparedVenue
} from '../../../src/lib/compare/compared-listing';

const venueItem = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'v-1',
    slug: 'parrilla-sur',
    name: 'Parrilla Sur',
    type: 'PARRILLA',
    priceRange: 'HIGH',
    entryKind: 'paid',
    entryPriceFrom: 350000,
    averageRating: 4.5,
    reviewsCount: 12,
    openingHours: null,
    destination: { id: 'd-1', name: 'Colón', slug: 'colon' },
    amenities: [{ amenityId: 'a', slug: 'wifi' }, { amenityId: 'b', slug: '' }, { amenityId: 'c' }],
    features: [{ featureId: 'f', slug: 'vegan_friendly' }],
    media: {},
    ...over
});

const experienceItem = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'e-1',
    slug: 'kayak',
    name: 'Kayak',
    type: 'EXCURSION',
    priceFrom: 2000000,
    priceUnit: 'per_person',
    isPriceOnRequest: false,
    durationMinutes: 90,
    averageRating: 0,
    reviewsCount: 0,
    destination: { id: 'd-2', name: 'Concordia', slug: 'concordia' },
    media: {},
    ...over
});

describe('toComparedVenue', () => {
    it('keeps the compared attributes and only well-formed catalog slugs', () => {
        // Act
        const venue = toComparedVenue({ item: venueItem(), locale: 'es' });

        // Assert
        expect(venue).toMatchObject({
            id: 'v-1',
            slug: 'parrilla-sur',
            type: 'PARRILLA',
            priceRange: 'HIGH',
            entryKind: 'paid',
            entryPriceFromCents: 350000,
            destinationName: 'Colón',
            averageRating: 4.5,
            reviewsCount: 12,
            amenitySlugs: ['wifi'],
            featureSlugs: ['vegan_friendly']
        });
        expect(venue.imageUrl).toBeNull();
    });

    it('drops an entry price unless the entry is paid', () => {
        expect(
            toComparedVenue({ item: venueItem({ entryKind: 'free' }), locale: 'es' })
                .entryPriceFromCents
        ).toBeNull();
        expect(
            toComparedVenue({ item: venueItem({ entryKind: undefined }), locale: 'es' }).entryKind
        ).toBeNull();
    });
});

describe('toComparedExperience', () => {
    it('reads the price per unit and the duration', () => {
        // Act
        const experience = toComparedExperience({ item: experienceItem(), locale: 'es' });

        // Assert
        expect(experience).toMatchObject({
            priceCents: 2000000,
            priceUnit: 'per_person',
            durationMinutes: 90,
            destinationName: 'Concordia'
        });
    });

    it('treats a price on request as no price and no unit', () => {
        const experience = toComparedExperience({
            item: experienceItem({ isPriceOnRequest: true }),
            locale: 'es'
        });

        expect(experience.priceCents).toBeNull();
        expect(experience.priceUnit).toBeNull();
    });

    it('reads a missing duration as null', () => {
        expect(
            toComparedExperience({
                item: experienceItem({ durationMinutes: undefined }),
                locale: 'es'
            }).durationMinutes
        ).toBeNull();
    });
});

describe('bestIdsBy', () => {
    const items = [
        { id: 'a', n: 10 },
        { id: 'b', n: 5 },
        { id: 'c', n: 5 },
        { id: 'd', n: null }
    ];

    it('returns every tied winner of the cheapest and ignores missing values', () => {
        expect(bestIdsBy({ items, pick: (i) => i.n, prefer: 'min' })).toEqual(['b', 'c']);
    });

    it('returns the highest for max', () => {
        expect(bestIdsBy({ items, pick: (i) => i.n, prefer: 'max' })).toEqual(['a']);
    });

    it('names nobody with fewer than two comparable values', () => {
        expect(bestIdsBy({ items: items.slice(0, 1), pick: (i) => i.n, prefer: 'min' })).toEqual(
            []
        );
        expect(
            bestIdsBy({ items: [items[0], items[3]], pick: (i) => i?.n, prefer: 'min' })
        ).toEqual([]);
    });
});
