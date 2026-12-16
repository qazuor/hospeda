import { describe, expect, it } from 'vitest';
import { MAX_COMPARE_REQUEST_IDS } from '../../accommodation/accommodation.comparison.schema.js';
import {
    ExperienceComparisonItemSchema,
    ExperienceComparisonRequestSchema,
    ExperienceComparisonResponseSchema
} from '../experience.comparison.schema.js';

const uuid = (i: number): string => `f47ac10b-58cc-4372-a567-${i.toString(16).padStart(12, '0')}`;

describe('ExperienceComparisonRequestSchema', () => {
    it('accepts 2 ids up to the shared ceiling', () => {
        // Arrange / Act
        const min = ExperienceComparisonRequestSchema.safeParse({ ids: [uuid(1), uuid(2)] });
        const max = ExperienceComparisonRequestSchema.safeParse({
            ids: Array.from({ length: MAX_COMPARE_REQUEST_IDS }, (_, i) => uuid(i))
        });
        // Assert
        expect(min.success).toBe(true);
        expect(max.success).toBe(true);
    });

    it('rejects fewer than 2 ids, too many ids and non-uuid ids', () => {
        expect(ExperienceComparisonRequestSchema.safeParse({ ids: [uuid(1)] }).success).toBe(false);
        expect(
            ExperienceComparisonRequestSchema.safeParse({
                ids: Array.from({ length: MAX_COMPARE_REQUEST_IDS + 1 }, (_, i) => uuid(i))
            }).success
        ).toBe(false);
        expect(ExperienceComparisonRequestSchema.safeParse({ ids: ['x', 'y'] }).success).toBe(
            false
        );
    });
});

describe('ExperienceComparisonResponseSchema', () => {
    it('keeps the compared attributes and drops everything else', () => {
        // Arrange
        const raw = {
            items: [
                {
                    id: uuid(1),
                    slug: 'alpha-place',
                    name: 'Alpha Place',
                    summary: 'A summary that is long enough',
                    type: 'EXCURSION',
                    priceFrom: 1200000,
                    priceUnit: 'per_person',
                    isPriceOnRequest: false,
                    durationMinutes: 180,
                    averageRating: 4.5,
                    reviewsCount: 3,
                    isFeatured: false,
                    ownerId: uuid(99),
                    adminInfo: { notes: 'private' }
                }
            ]
        };
        // Act
        const parsed = ExperienceComparisonResponseSchema.parse(raw);
        // Assert
        const item = parsed.items[0] as Record<string, unknown>;
        expect(item.id).toBe(uuid(1));
        expect(item.averageRating).toBe(4.5);
        expect(item.priceFrom).toBe(1200000);
        expect(item.durationMinutes).toBe(180);
        expect(item).not.toHaveProperty('ownerId');
        expect(item).not.toHaveProperty('adminInfo');
    });

    it('exposes the amenity and feature catalog rows when present', () => {
        const shape = ExperienceComparisonItemSchema.shape;
        expect(Object.keys(shape)).toEqual(
            expect.arrayContaining(['amenities', 'features', 'type'])
        );
    });
});
