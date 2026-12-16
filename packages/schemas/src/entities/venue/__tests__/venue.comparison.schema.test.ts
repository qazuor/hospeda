import { describe, expect, it } from 'vitest';
import { MAX_COMPARE_REQUEST_IDS } from '../../accommodation/accommodation.comparison.schema.js';
import {
    VenueComparisonItemSchema,
    VenueComparisonRequestSchema,
    VenueComparisonResponseSchema
} from '../venue.comparison.schema.js';

const uuid = (i: number): string => `f47ac10b-58cc-4372-a567-${i.toString(16).padStart(12, '0')}`;

describe('VenueComparisonRequestSchema', () => {
    it('accepts 2 ids up to the shared ceiling', () => {
        // Arrange / Act
        const min = VenueComparisonRequestSchema.safeParse({ ids: [uuid(1), uuid(2)] });
        const max = VenueComparisonRequestSchema.safeParse({
            ids: Array.from({ length: MAX_COMPARE_REQUEST_IDS }, (_, i) => uuid(i))
        });
        // Assert
        expect(min.success).toBe(true);
        expect(max.success).toBe(true);
    });

    it('rejects fewer than 2 ids, too many ids and non-uuid ids', () => {
        expect(VenueComparisonRequestSchema.safeParse({ ids: [uuid(1)] }).success).toBe(false);
        expect(
            VenueComparisonRequestSchema.safeParse({
                ids: Array.from({ length: MAX_COMPARE_REQUEST_IDS + 1 }, (_, i) => uuid(i))
            }).success
        ).toBe(false);
        expect(VenueComparisonRequestSchema.safeParse({ ids: ['x', 'y'] }).success).toBe(false);
    });
});

describe('VenueComparisonResponseSchema', () => {
    it('keeps the compared attributes and drops everything else', () => {
        // Arrange
        const raw = {
            items: [
                {
                    id: uuid(1),
                    slug: 'alpha-place',
                    name: 'Alpha Place',
                    summary: 'A summary that is long enough',
                    type: 'RESTAURANT',
                    priceRange: 'MID',
                    entryKind: 'paid',
                    entryPriceFrom: 500000,
                    averageRating: 4.5,
                    reviewsCount: 3,
                    isFeatured: false,
                    ownerId: uuid(99),
                    adminInfo: { notes: 'private' }
                }
            ]
        };
        // Act
        const parsed = VenueComparisonResponseSchema.parse(raw);
        // Assert
        const item = parsed.items[0] as Record<string, unknown>;
        expect(item.id).toBe(uuid(1));
        expect(item.averageRating).toBe(4.5);
        expect(item.priceRange).toBe('MID');
        expect(item.entryPriceFrom).toBe(500000);
        expect(item).not.toHaveProperty('ownerId');
        expect(item).not.toHaveProperty('adminInfo');
    });

    it('exposes the amenity and feature catalog rows when present', () => {
        const shape = VenueComparisonItemSchema.shape;
        expect(Object.keys(shape)).toEqual(
            expect.arrayContaining(['amenities', 'features', 'type'])
        );
    });
});
