/**
 * @file llms-accommodation-types.test.ts
 * @description The accommodation type landings `llms.txt` lists (HOS-3085).
 * The indexability predicate itself is tested in `listing-indexability.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { resolveIndexableAccommodationTypes } from '../../../src/lib/seo/llms-accommodation-types';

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
