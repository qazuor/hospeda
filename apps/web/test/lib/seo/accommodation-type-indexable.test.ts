/**
 * @file accommodation-type-indexable.test.ts
 * @description The accommodation type landing indexability rule, shared by the
 * page and `llms.txt` (HOS-3085).
 */

import { describe, expect, it } from 'vitest';
import {
    isAccommodationTypeLandingIndexable,
    resolveIndexableAccommodationTypes
} from '../../../src/lib/seo/accommodation-type-indexable';

describe('isAccommodationTypeLandingIndexable', () => {
    it.each([
        [{ loadFailed: false, total: 3 }, true],
        [{ loadFailed: false, total: 0 }, false],
        [{ loadFailed: true, total: 3 }, false]
    ])('%j → %s', (input, expected) => {
        expect(isAccommodationTypeLandingIndexable(input)).toBe(expected);
    });
});

describe('resolveIndexableAccommodationTypes', () => {
    it('counts per type, keeps only populated types, in enum order, with their slug', () => {
        // Arrange
        const items = [
            { type: 'HOTEL' },
            { type: 'CABIN' },
            { type: 'CABIN' },
            { type: 'NOT_A_TYPE' },
            { type: null },
            {}
        ];

        // Act
        const result = resolveIndexableAccommodationTypes({ items });

        // Assert
        expect(result).toEqual(
            expect.arrayContaining([
                { type: 'CABIN', slug: 'cabana', count: 2 },
                { type: 'HOTEL', slug: 'hotel', count: 1 }
            ])
        );
        expect(result).toHaveLength(2);
    });

    it('returns nothing for an empty catalog', () => {
        expect(resolveIndexableAccommodationTypes({ items: [] })).toEqual([]);
    });
});
