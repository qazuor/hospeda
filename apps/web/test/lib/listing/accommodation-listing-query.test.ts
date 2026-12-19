/**
 * @file accommodation-listing-query.test.ts
 * @description HOS-3158: the shared accommodation listing query helper is the single
 * source of truth for the SSR page and the AI search preview, including the sort
 * resolution and the `distance` degrade rule.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readAccommodationListingQuery } from '../../../src/lib/listing/accommodation-listing-query';

const read = (qs: string) =>
    readAccommodationListingQuery({
        url: new URL(`https://x.test/es/alojamientos/${qs}`)
    });

describe('readAccommodationListingQuery', () => {
    it('resolves the default featured sort and fixed page size', () => {
        const { sortKey, query } = read('');
        expect(sortKey).toBe('featured');
        expect(query).toMatchObject({
            page: 1,
            pageSize: 20,
            sortBy: 'isFeatured',
            sortOrder: 'desc',
            includeAmenities: true
        });
    });

    it('resolves an explicit sort key', () => {
        expect(read('?sortBy=priceAsc').query).toMatchObject({
            sortBy: 'price',
            sortOrder: 'asc'
        });
        expect(read('?sortBy=priceAsc').sortKey).toBe('priceAsc');
    });

    it('degrades `distance` to the default when no geo radius is active', () => {
        const { sortKey, query } = read('?sortBy=distance');
        expect(sortKey).toBe('featured');
        expect(query).toMatchObject({ sortBy: 'isFeatured', sortOrder: 'desc' });
    });

    it('keeps `distance` when a geo radius is active', () => {
        const { sortKey, query } = read('?sortBy=distance&latitude=-32.4&longitude=-58.2&radius=5');
        expect(sortKey).toBe('distance');
        expect(query).toMatchObject({ sortBy: 'distance', sortOrder: 'asc' });
    });

    it('the SSR page builds its list request through the shared helper', () => {
        const source = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/alojamientos/index.astro'),
            'utf8'
        );
        expect(source).toContain('readAccommodationListingQuery({ url })');
        expect(source).toContain('accommodationsApi.list(listingQuery.query)');
    });
});
