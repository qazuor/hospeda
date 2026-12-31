/**
 * Integration tests for GET /api/v1/public/users/:id/accommodations
 *
 * Verifies that the dedicated owner-accommodations endpoint:
 *   (a) is registered and reachable
 *   (b) does not require authentication
 *   (c) returns a paginated envelope (items + pagination) on success
 *   (d) returns an empty list — NOT 404 — for a non-existent user ID
 *   (e) accepts valid pagination query params without returning 400
 *   (f) rejects invalid path param (non-UUID) with 400
 *
 * `AccommodationService.search` is replaced by a hoisted spy, so every status here is
 * derived from the route code, not from whatever a database happens to answer. Full
 * data-layer assertions (e.g. only ACTIVE records returned) belong in a dedicated e2e
 * suite. The tests here focus on the route-level contract: status codes, response shape,
 * the arguments handed to the service, and validation.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const { searchSpy, summariesSpy } = vi.hoisted(() => ({
    searchSpy: vi.fn(),
    summariesSpy: vi.fn()
}));

vi.mock('@repo/db', async () => ({
    ...(await import('../../../helpers/mocks/db-mock')).createDbMock(),
    findUnitSummariesForPage: summariesSpy
}));

vi.mock('../../../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodations: async ({ listings }: { listings: readonly unknown[] }) => listings
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    AccommodationService: vi.fn().mockImplementation(function () {
        return { search: searchSpy };
    })
}));

const BASE = '/api/v1/public/users';

/** A syntactically-valid UUID that does not correspond to any real user. */
const NONEXISTENT_USER_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** A deliberately invalid (non-UUID) path segment. */
const INVALID_ID = 'not-a-uuid';

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

describe('GET /api/v1/public/users/:id/accommodations', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        // The public response cache keys by path + query: without this a prior test's
        // answer is replayed and the service spy is never reached.
        clearCache();
        searchSpy.mockReset();
        summariesSpy.mockReset();
        searchSpy.mockResolvedValue({ data: { items: [], total: 0 } });
    });

    const get = (path: string) => app.request(path, { method: 'GET', headers: HEADERS });

    // -----------------------------------------------------------------------
    // Route registration + public access
    // -----------------------------------------------------------------------

    describe('Route registration', () => {
        it('should be registered and answer 200 without authentication', async () => {
            const res = await get(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`);

            expect(res.status).toBe(200);
            expect(searchSpy).toHaveBeenCalledOnce();
        });
    });

    // -----------------------------------------------------------------------
    // Non-existent user → empty list, NOT 404
    // -----------------------------------------------------------------------

    describe('Non-existent user ID', () => {
        it('should return HTTP 200 with an empty items array (not 404)', async () => {
            const res = await get(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.items).toEqual([]);
            expect(body.data.pagination.total).toBe(0);
        });

        it('should return 200 with an empty list when the service errors (not a 5xx)', async () => {
            searchSpy.mockResolvedValue({ error: { code: 'INTERNAL_ERROR', message: 'db down' } });

            const res = await get(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.items).toEqual([]);
            expect(body.data.pagination.total).toBe(0);
        });

        it('should scope the search to the path id with a guest actor, not the caller', async () => {
            await get(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`);

            const [actor, input] = searchSpy.mock.calls[0] as [
                { roles: string[] },
                Record<string, unknown>
            ];
            expect(input.ownerId).toBe(NONEXISTENT_USER_UUID);
            expect(actor.roles).toEqual(['GUEST']);
        });
    });

    // -----------------------------------------------------------------------
    // Response shape (paginated envelope)
    // -----------------------------------------------------------------------

    describe('Response shape', () => {
        it('should return a JSON body with success, data.items and data.pagination', async () => {
            const res = await get(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body).toHaveProperty('success', true);
            expect(body.data).toHaveProperty('items');
            expect(body.data.pagination).toMatchObject({
                page: 1,
                total: 0,
                totalPages: 0
            });
            expect(body.data.pagination).toHaveProperty('pageSize');
        });
    });

    // -----------------------------------------------------------------------
    // Units of a complex or hotel (HOS-55)
    // -----------------------------------------------------------------------

    describe('Units of a complex or hotel (HOS-55)', () => {
        const ROW = {
            id: '123e4567-e89b-42d3-a456-426614174002',
            slug: 'casa-test',
            name: 'Casa Test',
            type: 'HOUSE',
            summary: 'A short summary for testing purposes here.',
            description: 'A longer description that satisfies the minimum length requirement.',
            destinationId: '123e4567-e89b-42d3-a456-426614174001',
            price: { price: 18_000, currency: 'ARS' },
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z')
        };
        const SUMMARY = {
            unitCount: 5,
            unitGroupSummaries: [{ name: 'Dormi mixto', price: 18_000, saleMode: 'BED' }],
            fromPriceSaleMode: 'BED',
            matchedPlaces: 22
        };

        /** The items the route answers when the service finds these rows. */
        const itemsOf = async (rows: readonly object[]) => {
            clearCache();
            searchSpy.mockResolvedValue({ data: { items: rows, total: rows.length } });
            const res = await get(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`);
            expect(res.status).toBe(200);
            return (await res.json()).data.items as Record<string, unknown>[];
        };

        it('gives a hostel its unit fields, with one query for the page', async () => {
            const hostel = { ...ROW, family: 'HOTEL', unitNoun: 'ROOM' };
            const other = { ...hostel, id: '123e4567-e89b-42d3-a456-426614174003' };
            const common = { ...ROW, id: '123e4567-e89b-42d3-a456-426614174004', family: 'SINGLE' };
            summariesSpy.mockResolvedValue(new Map([hostel, other].map(({ id }) => [id, SUMMARY])));

            const items = await itemsOf([hostel, common, other]);

            expect(items[0]).toMatchObject({ family: 'HOTEL', unitNoun: 'ROOM', ...SUMMARY });
            expect(items[2]).toMatchObject({ id: other.id, ...SUMMARY });
            expect(summariesSpy).toHaveBeenCalledOnce();
            expect(summariesSpy).toHaveBeenCalledWith({
                accommodationIds: [hostel.id, other.id],
                params: {}
            });
        });

        it('answers a common listing as before, without the query', async () => {
            const [before] = await itemsOf([ROW]);
            const [item] = await itemsOf([{ ...ROW, family: 'SINGLE', unitNoun: null }]);

            expect(item).toMatchObject({ id: ROW.id, name: ROW.name });
            expect(item).toEqual(before);
            expect(item).not.toHaveProperty('family');
            expect(item).not.toHaveProperty('unitNoun');
            expect(summariesSpy).not.toHaveBeenCalled();
        });
    });

    // -----------------------------------------------------------------------
    // Pagination query params
    // -----------------------------------------------------------------------

    describe('Pagination query params', () => {
        it('should accept ?page=1&pageSize=4 and use pageSize=4 in the envelope', async () => {
            const res = await get(
                `${BASE}/${NONEXISTENT_USER_UUID}/accommodations?page=1&pageSize=4`
            );

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.pagination.pageSize).toBe(4);
            expect(searchSpy.mock.calls[0]?.[1]).toMatchObject({ page: 1, pageSize: 4 });
        });

        it('should reject unknown query params with 400', async () => {
            const res = await get(
                `${BASE}/${NONEXISTENT_USER_UUID}/accommodations?ownerId=override`
            );

            // The route factory rejects unknown params. `ownerId` must NOT be
            // accepted as a query param — it is injected from the path server-side.
            expect(res.status).toBe(400);
            expect(searchSpy).not.toHaveBeenCalled();
        });
    });

    // -----------------------------------------------------------------------
    // Path param validation
    // -----------------------------------------------------------------------

    describe('Path param validation', () => {
        it('should return 400 for a non-UUID path param', async () => {
            const res = await get(`${BASE}/${INVALID_ID}/accommodations`);

            // The route declares `id: z.string().uuid()` so the framework rejects it.
            expect(res.status).toBe(400);
            expect(searchSpy).not.toHaveBeenCalled();
        });
    });

    // -----------------------------------------------------------------------
    // HTTP method restrictions
    // -----------------------------------------------------------------------

    describe('HTTP method restrictions', () => {
        it('should answer 404 to POST (no POST route on this path)', async () => {
            const res = await app.request(`${BASE}/${NONEXISTENT_USER_UUID}/accommodations`, {
                method: 'POST',
                headers: { ...HEADERS, 'content-type': 'application/json' },
                body: JSON.stringify({})
            });

            expect(res.status).toBe(404);
        });
    });
});
