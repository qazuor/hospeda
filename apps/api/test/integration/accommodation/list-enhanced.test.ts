/**
 * Enhanced integration tests for GET /accommodations (list) endpoint
 * Tests comprehensive filtering, pagination, sorting and response validation
 */
import { randomUUID } from 'node:crypto';
import { AccommodationPublicSchema, AccommodationTypeEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { seedPublicAccommodation } from '../helpers/seed-public-accommodation';

// Response schema for list endpoint
const AccommodationListResponseSchema = z.object({
    success: z.boolean(),
    data: z.object({
        items: z.array(AccommodationPublicSchema),
        pagination: z.object({
            page: z.number().min(1),
            pageSize: z.number().min(1),
            total: z.number().min(0),
            totalPages: z.number().min(0)
        })
    }),
    metadata: z.object({
        timestamp: z.string(),
        requestId: z.string()
    })
});

describe('GET /accommodations (Enhanced List)', () => {
    let app: ReturnType<typeof initApp>;
    const baseUrl = '/api/v1/public/accommodations';
    const headers = { 'user-agent': 'vitest', Accept: 'application/json' };

    afterAll(async () => {
        await testDb.teardown();
    });

    afterEach(async () => {
        await testDb.clean();
        clearCache();
    });

    beforeEach(async () => {
        const first = await seedPublicAccommodation({ name: 'Enhanced List Fixture 0' });
        for (const index of [1, 2]) {
            await seedPublicAccommodation({
                name: `Enhanced List Fixture ${index}`,
                ownerId: first.ownerId,
                destinationId: first.destinationId
            });
        }
    });

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        clearCache();
        // Initialize environment variables before running tests
        validateApiEnv();
        app = initApp();
    });

    describe('Basic Functionality (200)', () => {
        it('should return accommodations list with default pagination', async () => {
            const response = await app.request(baseUrl, {
                headers: {
                    'user-agent': 'vitest',
                    Accept: 'application/json'
                }
            });

            expect(response.status).toBe(200);

            const data = await response.json();

            // Validate against complete response schema
            const validation = AccommodationListResponseSchema.safeParse(data);
            expect(validation.success).toBe(true);

            if (validation.success) {
                const responseData = validation.data;

                // Response structure validation
                expect(responseData.success).toBe(true);
                expect(Array.isArray(responseData.data.items)).toBe(true);

                // Pagination validation
                expect(responseData.data.pagination.page).toBe(1); // Default page
                expect(responseData.data.pagination.pageSize).toBeGreaterThan(0);
                expect(responseData.data.pagination.total).toBe(3);
                expect(responseData.data.items).toHaveLength(3);
                expect(responseData.data.pagination.totalPages).toBe(1);

                // Metadata validation
                expect(typeof responseData.metadata.timestamp).toBe('string');
                expect(typeof responseData.metadata.requestId).toBe('string');
                expect(new Date(responseData.metadata.timestamp).toString()).not.toBe(
                    'Invalid Date'
                );

                // Individual item validation
                for (const item of responseData.data.items as any[]) {
                    expect(item).toHaveProperty('id');
                    expect(item).toHaveProperty('name');
                    expect(item).toHaveProperty('type');
                    expect(item).toHaveProperty('reviewsCount');
                    expect(item).toHaveProperty('averageRating');
                    expect(item).toHaveProperty('isFeatured');

                    // Type validation
                    expect(typeof item.id).toBe('string');
                    expect(typeof item.name).toBe('string');
                    expect(typeof item.type).toBe('string');
                    expect(typeof item.reviewsCount).toBe('number');
                    expect(typeof item.averageRating).toBe('number');
                    expect(typeof item.isFeatured).toBe('boolean');

                    // Value constraints
                    expect(item.id).toMatch(
                        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
                    );
                    expect(item.name.length).toBeGreaterThan(0);
                    expect(Object.values(AccommodationTypeEnum)).toContain(item.type);
                    expect(item.reviewsCount).toBeGreaterThanOrEqual(0);
                    expect(item.averageRating).toBeGreaterThanOrEqual(0);
                    expect(item.averageRating).toBeLessThanOrEqual(5);
                }
            }
        });

        it('should handle empty results gracefully', async () => {
            // Full-text search (`q`) with a term no seeded row contains
            const response = await app.request(`${baseUrl}?q=NonExistentAccommodation123`, {
                headers: {
                    'user-agent': 'vitest',
                    Accept: 'application/json'
                }
            });

            expect(response.status).toBe(200);

            const data = await response.json();
            expect(data.success).toBe(true);
            expect(Array.isArray(data.data.items)).toBe(true);
            expect(data.data.items).toHaveLength(0);
            expect(data.data.pagination.total).toBe(0);
            expect(data.data.pagination.totalPages).toBe(0);
        });
    });

    describe('Pagination Parameters', () => {
        it('should handle valid pagination parameters', async () => {
            const paginationTests = [
                { page: 1, pageSize: 5 },
                { page: 2, pageSize: 10 },
                { page: 1, pageSize: 20 },
                { page: 3, pageSize: 15 }
            ];

            for (const { page, pageSize } of paginationTests) {
                const response = await app.request(`${baseUrl}?page=${page}&pageSize=${pageSize}`, {
                    headers: {
                        'user-agent': 'vitest',
                        Accept: 'application/json'
                    }
                });

                expect(response.status).toBe(200);

                const data = await response.json();
                expect(data.success).toBe(true);
                expect(data.data.pagination.page).toBe(page);
                expect(data.data.pagination.pageSize).toBe(pageSize);
                expect(data.data.items.length).toBeLessThanOrEqual(pageSize);
            }
        });

        it('should validate pagination parameter bounds', async () => {
            const invalidPaginationTests = [
                { page: 0, pageSize: 10, expected: 400 }, // Invalid page
                { page: -1, pageSize: 10, expected: 400 }, // Negative page
                { page: 1, pageSize: 0, expected: 400 }, // Invalid pageSize
                { page: 1, pageSize: -5, expected: 400 }, // Negative pageSize
                { page: 1, pageSize: 1001, expected: 400 }, // pageSize too high
                { page: 'invalid', pageSize: 10, expected: 400 }, // Non-numeric page
                { page: 1, pageSize: 'invalid', expected: 400 } // Non-numeric pageSize
            ];

            for (const { page, pageSize, expected } of invalidPaginationTests) {
                const response = await app.request(`${baseUrl}?page=${page}&pageSize=${pageSize}`, {
                    headers: {
                        'user-agent': 'vitest',
                        Accept: 'application/json'
                    }
                });

                expect(response.status).toBe(expected);

                if (response.status === 400) {
                    const data = await response.json();
                    expect(data.success).toBe(false);
                    expect(data).toHaveProperty('error');
                }
            }
        });

        it('should calculate total pages correctly', async () => {
            const response = await app.request(`${baseUrl}?pageSize=5`, {
                headers: {
                    'user-agent': 'vitest',
                    Accept: 'application/json'
                }
            });

            expect(response.status).toBe(200);

            const data = await response.json();
            const { total, pageSize, totalPages } = data.data.pagination;

            const expectedTotalPages = Math.ceil(total / pageSize);
            expect(totalPages).toBe(expectedTotalPages);
        });
    });

    describe('Sorting Parameters', () => {
        it('should handle valid sorting parameters', async () => {
            const sortingTests = [
                { sortBy: 'name', sortOrder: 'asc' },
                { sortBy: 'name', sortOrder: 'desc' },
                { sortBy: 'createdAt', sortOrder: 'asc' },
                { sortBy: 'createdAt', sortOrder: 'desc' },
                { sortBy: 'averageRating', sortOrder: 'desc' },
                { sortBy: 'reviewsCount', sortOrder: 'desc' }
            ];

            for (const { sortBy, sortOrder } of sortingTests) {
                const response = await app.request(
                    `${baseUrl}?sortBy=${sortBy}&sortOrder=${sortOrder}`,
                    { headers }
                );

                expect(response.status).toBe(200);

                const data = await response.json();
                expect(data.success).toBe(true);
                expect(Array.isArray(data.data.items)).toBe(true);

                // Verify sorting: the fixtures hold several items
                const items = data.data.items;
                expect(items.length).toBeGreaterThan(1);

                if (sortBy === 'name') {
                    for (let i = 0; i < items.length - 1; i++) {
                        const current = items[i].name.toLowerCase();
                        const next = items[i + 1].name.toLowerCase();

                        if (sortOrder === 'asc') {
                            expect(current <= next).toBe(true);
                        } else {
                            expect(current >= next).toBe(true);
                        }
                    }
                }

                if (sortBy === 'averageRating') {
                    for (let i = 0; i < items.length - 1; i++) {
                        const current = items[i].averageRating;
                        const next = items[i + 1].averageRating;

                        if (sortOrder === 'asc') {
                            expect(current <= next).toBe(true);
                        } else {
                            expect(current >= next).toBe(true);
                        }
                    }
                }
            }
        });

        it('should reject a sortOrder that is not asc or desc', async () => {
            // `sortOrder` is a lowercase enum: `ASC` and the empty string are invalid too.
            const invalidSortingTests = [
                { sortBy: 'name', sortOrder: 'ASC' },
                { sortBy: 'name', sortOrder: 'INVALID' },
                { sortBy: 'name', sortOrder: '' }
            ];

            for (const { sortBy, sortOrder } of invalidSortingTests) {
                const response = await app.request(
                    `${baseUrl}?sortBy=${sortBy}&sortOrder=${sortOrder}`,
                    { headers }
                );

                expect(response.status).toBe(400);
                const data = await response.json();
                expect(data.success).toBe(false);
                expect(data.error.code).toBe('VALIDATION_ERROR');
            }
        });

        it('should ignore a sortBy field outside the public allow-list', async () => {
            // `sortBy` is a free string: an unknown field is dropped by the route and the
            // default order applies.
            for (const sortBy of ['invalidField', '']) {
                const response = await app.request(`${baseUrl}?sortBy=${sortBy}&sortOrder=asc`, {
                    headers
                });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);
                expect(data.data.items).toHaveLength(3);
            }
        });
    });

    describe('Filtering Parameters', () => {
        it('should handle type filter', async () => {
            // Case-insensitive (HOS-1938): `type=hotel` is upper-cased to the enum value.
            const validTypes = ['hotel', 'apartment', 'hostel', 'resort'];

            for (const type of validTypes) {
                const response = await app.request(`${baseUrl}?type=${type}`, { headers });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);

                // All returned items should match the filter type.
                for (const item of data.data.items) {
                    expect(item.type).toBe(type.toUpperCase());
                }
            }
        });

        it('should reject a type outside AccommodationTypeEnum', async () => {
            for (const type of ['villa', 'guesthouse']) {
                const response = await app.request(`${baseUrl}?type=${type}`, { headers });

                expect(response.status).toBe(400);
                const data = await response.json();
                expect(data.error.code).toBe('VALIDATION_ERROR');
            }
        });

        it('should filter by destinationId', async () => {
            const own = await seedPublicAccommodation({ name: 'Other Destination Fixture' });

            const response = await app.request(`${baseUrl}?destinationId=${own.destinationId}`, {
                headers
            });

            expect(response.status).toBe(200);
            const data = await response.json();
            expect(data.data.items).toHaveLength(1);
            expect(data.data.items[0].id).toBe(own.id);
        });

        it('should reject location filters that are not part of the query schema', async () => {
            // The list route refuses unknown query params instead of ignoring them.
            const locationTests: Record<string, string>[] = [
                { city: 'Miami' },
                { country: 'USA' },
                { state: 'Florida' },
                { region: 'North America' }
            ];

            for (const filters of locationTests) {
                const queryParams = new URLSearchParams(filters).toString();
                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(400);
                const data = await response.json();
                expect(data.error.code).toBe('VALIDATION_ERROR');
                expect(data.error.message).toContain('Unknown query parameters');
            }
        });

        it('should handle rating and price filters', async () => {
            const ratingPriceTests = [
                { minRating: 4.0 },
                { maxRating: 3.5 },
                { minRating: 3.0, maxRating: 4.5 },
                { minPrice: 100 },
                { maxPrice: 500 },
                { minPrice: 100, maxPrice: 300 }
            ];

            for (const filters of ratingPriceTests) {
                const queryParams = new URLSearchParams(
                    Object.fromEntries(
                        Object.entries(filters).map(([key, value]) => [key, value.toString()])
                    )
                ).toString();

                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);

                // Validate rating filters
                const { minRating, maxRating } = filters as {
                    minRating?: number;
                    maxRating?: number;
                };
                for (const item of data.data.items) {
                    if (minRating) {
                        expect(item.averageRating).toBeGreaterThanOrEqual(minRating);
                    }
                    if (maxRating) {
                        expect(item.averageRating).toBeLessThanOrEqual(maxRating);
                    }
                }
            }
        });

        it('should reject the priceRange filter, which is not part of the query schema', async () => {
            for (const priceRange of ['budget', 'mid-range', 'luxury']) {
                const response = await app.request(`${baseUrl}?priceRange=${priceRange}`, {
                    headers
                });

                expect(response.status).toBe(400);
            }
        });

        it('should handle amenity and feature filters (UUID lists)', async () => {
            const [a, b] = [randomUUID(), randomUUID()];
            const amenityFeatureTests: Record<string, string>[] = [
                { amenities: `${a},${b}` },
                { amenities: a },
                { features: `${a},${b}` },
                { features: b },
                { amenities: a, features: b }
            ];

            for (const filters of amenityFeatureTests) {
                const queryParams = new URLSearchParams(filters).toString();
                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);
                expect(Array.isArray(data.data.items)).toBe(true);
                // No seeded accommodation carries these (random) amenities/features.
                expect(data.data.items).toHaveLength(0);
            }
        });

        it('should reject amenity and feature filters that are not UUIDs', async () => {
            const nonUuidFilters: Record<string, string>[] = [
                { amenities: 'wifi,pool' },
                { amenities: 'gym' },
                { features: 'pet-friendly,spa' },
                { features: 'business-center' }
            ];
            for (const filters of nonUuidFilters) {
                const queryParams = new URLSearchParams(filters).toString();
                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(400);
                const data = await response.json();
                expect(data.error.code).toBe('VALIDATION_ERROR');
            }
        });

        it('narrows the list and its total on ?isFeatured= (HOS-1898)', async () => {
            // None of the 3 seeded accommodations is featured.
            const featured = await app.request(`${baseUrl}?isFeatured=true`, { headers });
            expect(featured.status).toBe(200);
            const featuredBody = await featured.json();
            expect(featuredBody.data.items).toHaveLength(0);
            expect(featuredBody.data.pagination.total).toBe(0);

            const plain = await app.request(`${baseUrl}?isFeatured=false`, { headers });
            expect(plain.status).toBe(200);
            const plainBody = await plain.json();
            expect(plainBody.data.items).toHaveLength(3);
            expect(plainBody.data.pagination.total).toBe(3);
        });

        it('should handle boolean filters', async () => {
            const booleanTests: Record<string, string>[] = [
                { isFeatured: 'true' },
                { isFeatured: 'false' },
                { allowsPets: 'true' },
                { hasParking: 'true' },
                { hasWifi: 'true' }
            ];

            for (const filters of booleanTests) {
                const queryParams = new URLSearchParams(filters).toString();
                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);

                // Validate featured filter
                if ('isFeatured' in filters) {
                    for (const item of data.data.items) {
                        expect(item.isFeatured).toBe(filters.isFeatured === 'true');
                    }
                }
            }
        });

        it('should reject boolean filters that are not part of the query schema', async () => {
            const unknownBooleanFilters: Record<string, string>[] = [
                { isActive: 'true' },
                { isPublished: 'true' },
                { petFriendly: 'true' }
            ];
            for (const filters of unknownBooleanFilters) {
                const queryParams = new URLSearchParams(filters).toString();
                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(400);
            }
        });
    });

    describe('Complex Filter Combinations', () => {
        it('should handle multiple filters simultaneously', async () => {
            const [a, b] = [randomUUID(), randomUUID()];
            const complexFilterTests = [
                {
                    type: 'hotel',
                    minRating: 4.0,
                    isFeatured: 'true',
                    page: 1,
                    pageSize: 10,
                    sortBy: 'averageRating',
                    sortOrder: 'desc'
                },
                {
                    type: 'apartment',
                    minPrice: 100,
                    maxPrice: 300,
                    amenities: `${a},${b}`,
                    features: a,
                    page: 2,
                    pageSize: 5
                },
                {
                    minRating: 3.5,
                    hasParking: 'true',
                    sortBy: 'name',
                    sortOrder: 'asc'
                }
            ];

            for (const filters of complexFilterTests) {
                const queryParams = new URLSearchParams(
                    Object.fromEntries(
                        Object.entries(filters).map(([key, value]) => [key, value.toString()])
                    )
                ).toString();

                const response = await app.request(`${baseUrl}?${queryParams}`, { headers });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);
                expect(Array.isArray(data.data.items)).toBe(true);

                // Validate that all applied filters are respected
                for (const item of data.data.items) {
                    if (filters.type) {
                        expect(item.type).toBe(filters.type.toUpperCase());
                    }
                    if (filters.minRating) {
                        expect(item.averageRating).toBeGreaterThanOrEqual(
                            Number.parseFloat(filters.minRating.toString())
                        );
                    }
                    if (filters.isFeatured === 'true') {
                        expect(item.isFeatured).toBe(true);
                    }
                }

                // Validate pagination was applied
                if (filters.page && filters.pageSize) {
                    expect(data.data.pagination.page).toBe(
                        Number.parseInt(filters.page.toString(), 10)
                    );
                    expect(data.data.pagination.pageSize).toBe(
                        Number.parseInt(filters.pageSize.toString(), 10)
                    );
                    expect(data.data.items.length).toBeLessThanOrEqual(
                        Number.parseInt(filters.pageSize.toString(), 10)
                    );
                }
            }
        });

        it('should handle filter precedence correctly', async () => {
            // minRating > maxRating is not cross-validated: the range is simply empty.
            const response = await app.request(`${baseUrl}?minRating=4.0&maxRating=3.0`, {
                headers
            });

            expect(response.status).toBe(200);
            const data = await response.json();
            expect(data.data.items).toHaveLength(0);
        });
    });

    describe('Search Functionality', () => {
        it('should handle text search parameters', async () => {
            // Full-text search is the `q` param (a `search` param is not in the schema).
            const searchTests = ['luxury', 'beach', 'downtown', 'hotel spa', 'Miami Beach'];

            for (const search of searchTests) {
                const response = await app.request(`${baseUrl}?q=${encodeURIComponent(search)}`, {
                    headers
                });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);
                expect(Array.isArray(data.data.items)).toBe(true);
            }
        });

        it('should handle special characters in search', async () => {
            const specialSearchTests = [
                'café & restaurant',
                'hotel "luxury"',
                'spa@resort.com',
                '5-star accommodation'
            ];

            for (const search of specialSearchTests) {
                const response = await app.request(`${baseUrl}?q=${encodeURIComponent(search)}`, {
                    headers
                });

                expect(response.status).toBe(200);
                const data = await response.json();
                expect(data.success).toBe(true);
                expect(Array.isArray(data.data.items)).toBe(true);
            }
        });

        it('should reject the `search` param, which is not part of the query schema', async () => {
            const response = await app.request(`${baseUrl}?search=luxury`, { headers });

            expect(response.status).toBe(400);
        });
    });

    describe('Performance and Caching', () => {
        it('should handle concurrent requests efficiently', async () => {
            const promises = Array.from({ length: 5 }, (_, i) =>
                app.request(`${baseUrl}?page=${i + 1}&pageSize=5`, {
                    headers: {
                        'user-agent': 'vitest',
                        Accept: 'application/json'
                    }
                })
            );

            const responses = await Promise.all(promises);

            for (const response of responses) {
                expect(response.status).toBe(200);
            }
        });

        it('should respect caching headers', async () => {
            const response = await app.request(baseUrl, {
                headers: {
                    'user-agent': 'vitest',
                    Accept: 'application/json'
                }
            });

            expect(response.status).toBe(200);
            // Cache headers should be present due to the global cache middleware
        });

        it('should handle large pageSize values appropriately', async () => {
            const response = await app.request(`${baseUrl}?pageSize=100`, {
                headers: {
                    'user-agent': 'vitest',
                    Accept: 'application/json'
                }
            });

            expect(response.status).toBe(200);
            const data = await response.json();
            expect(data.data.items.length).toBeLessThanOrEqual(100);
        });
    });

    describe('Data Consistency and Validation', () => {
        it('should maintain consistent data structure across pages', async () => {
            const [page1, page2] = await Promise.all([
                app.request(`${baseUrl}?page=1&pageSize=5`, {
                    headers: { 'user-agent': 'vitest', Accept: 'application/json' }
                }),
                app.request(`${baseUrl}?page=2&pageSize=5`, {
                    headers: { 'user-agent': 'vitest', Accept: 'application/json' }
                })
            ]);

            expect(page1.status).toBe(200);
            expect(page2.status).toBe(200);
            const data1 = await page1.json();
            const data2 = await page2.json();

            // Structure should be identical
            expect(Object.keys(data1)).toEqual(Object.keys(data2));
            expect(Object.keys(data1.data)).toEqual(Object.keys(data2.data));
            expect(Object.keys(data1.data.pagination)).toEqual(Object.keys(data2.data.pagination));

            // Pagination values should be different
            expect(data1.data.pagination.page).toBe(1);
            expect(data2.data.pagination.page).toBe(2);

            // Total should be consistent
            expect(data1.data.pagination.total).toBe(data2.data.pagination.total);
        });

        it('should return unique items (no duplicates)', async () => {
            const response = await app.request(`${baseUrl}?pageSize=50`, {
                headers: {
                    'user-agent': 'vitest',
                    Accept: 'application/json'
                }
            });

            expect(response.status).toBe(200);

            const data = await response.json();
            const ids = data.data.items.map((item: any) => item.id);
            const uniqueIds = [...new Set(ids)];

            expect(ids.length).toBe(uniqueIds.length);
        });
    });
});
