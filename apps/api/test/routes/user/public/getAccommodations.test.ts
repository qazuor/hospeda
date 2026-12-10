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

const { searchSpy } = vi.hoisted(() => ({ searchSpy: vi.fn() }));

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
