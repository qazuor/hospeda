import { describe, expect, it } from 'vitest';
import {
    AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS,
    AiListingSearchFiltersEventSchema,
    AiListingSearchIntentSchema,
    AiSearchChatRequestSchema,
    AiSearchVerticalSchema
} from '../../../src/index.js';

describe('AiListingSearchIntentSchema (HOS-3049)', () => {
    it('accepts a venue slot bag', () => {
        // Arrange
        const intent = {
            city: 'Colón',
            venueType: 'PARRILLA',
            businessLine: 'food',
            priceRange: 'MID',
            featureSlugs: ['sin_tacc']
        };

        // Act
        const result = AiListingSearchIntentSchema.safeParse(intent);

        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts an experience slot bag with peso bounds', () => {
        // Arrange / Act
        const result = AiListingSearchIntentSchema.safeParse({
            experienceType: 'BOAT_TRIP',
            maxPrice: 20000
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects a filter that does not exist', () => {
        // Arrange / Act
        const result = AiListingSearchIntentSchema.safeParse({ openNow: true });

        // Assert
        expect(result.success).toBe(false);
    });

    it('rejects a venue type that is not in the enum', () => {
        // Arrange / Act
        const result = AiListingSearchIntentSchema.safeParse({ venueType: 'ASADOR' });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('AiSearchChatRequestSchema vertical (HOS-3049)', () => {
    it('keeps a request without vertical valid (accommodation default)', () => {
        // Arrange / Act
        const result = AiSearchChatRequestSchema.safeParse({
            messages: [{ role: 'user', content: 'cabaña con pileta' }]
        });

        // Assert
        expect(result.success).toBe(true);
        expect(result.success && result.data.vertical).toBeUndefined();
    });

    it('accepts a venue request with listingFilters', () => {
        // Arrange / Act
        const result = AiSearchChatRequestSchema.safeParse({
            messages: [{ role: 'user', content: 'parrilla barata' }],
            vertical: 'venue',
            listingFilters: { venueType: 'PARRILLA' }
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects an unknown vertical', () => {
        // Arrange / Act
        const result = AiSearchChatRequestSchema.safeParse({
            messages: [{ role: 'user', content: 'x' }],
            vertical: 'event'
        });

        // Assert
        expect(result.success).toBe(false);
        expect(AiSearchVerticalSchema.options).toEqual(['accommodation', 'venue', 'experience']);
    });
});

describe('AiListingSearchFiltersEventSchema (HOS-3049)', () => {
    it('accepts URL-ready params', () => {
        // Arrange / Act
        const result = AiListingSearchFiltersEventSchema.safeParse({
            vertical: 'experience',
            params: { type: 'BOAT_TRIP', maxPrice: 2000000, amenities: ['a'] },
            intent: { experienceType: 'BOAT_TRIP' },
            confidence: 0.8
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('carries the terms that could not be applied, and rejects empty ones', () => {
        // Arrange
        const base = { vertical: 'venue', params: { q: 'pizza' }, intent: { q: 'pizza' } };

        // Act
        const ok = AiListingSearchFiltersEventSchema.safeParse({
            ...base,
            unappliedTerms: ['pet spa', 'Villa Imaginaria']
        });
        const empty = AiListingSearchFiltersEventSchema.safeParse({
            ...base,
            unappliedTerms: [' ']
        });

        // Assert
        expect(ok.success).toBe(true);
        expect(empty.success).toBe(false);
    });

    it('caps the listed terms at the shared constant and takes a non-negative omitted count', () => {
        // Arrange
        const base = { vertical: 'venue', params: {}, intent: {} };
        const terms = (n: number) => Array.from({ length: n }, (_, i) => `term ${i}`);

        // Act / Assert
        expect(
            AiListingSearchFiltersEventSchema.safeParse({
                ...base,
                unappliedTerms: terms(AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS),
                unappliedTermsOmitted: 3
            }).success
        ).toBe(true);
        expect(
            AiListingSearchFiltersEventSchema.safeParse({
                ...base,
                unappliedTerms: terms(AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS + 1)
            }).success
        ).toBe(false);
        expect(
            AiListingSearchFiltersEventSchema.safeParse({ ...base, unappliedTermsOmitted: -1 })
                .success
        ).toBe(false);
    });
});
