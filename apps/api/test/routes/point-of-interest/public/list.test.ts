/**
 * Tests for GET /api/v1/public/points-of-interest
 *
 * Covers: route registration, public access (no auth required), and
 * response shape. Mirrors `test/routes/venue/public/list.test.ts`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSearch } = vi.hoisted(() => ({ mockSearch: vi.fn() }));

// The route builds its own `PointOfInterestService`; this stand-in answers `search`.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    PointOfInterestService: class {
        search = mockSearch;
    }
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { POI_HEADERS, POI_ROW } from '../poi-route-fixtures';

const BASE = '/api/v1/public/points-of-interest';

describe('GET /api/v1/public/points-of-interest', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockSearch.mockReset();
        mockSearch.mockResolvedValue({ data: { items: [POI_ROW], total: 1 } });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 200 with the listed points of interest', async () => {
            const res = await app.request(BASE, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.items).toHaveLength(1);
            expect(body.data.items[0]).not.toHaveProperty('createdById');
            expect(body.data.pagination.total).toBe(1);
        });
    });

    // -------------------------------------------------------------------------
    // Public access
    // -------------------------------------------------------------------------

    describe('Public Access', () => {
        it('should not require authentication', async () => {
            const res = await app.request(BASE, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
        });
    });

    // -------------------------------------------------------------------------
    // Response shape
    // -------------------------------------------------------------------------

    describe('Response Shape', () => {
        it('should return JSON with success field', async () => {
            const res = await app.request(BASE, {
                method: 'GET',
                headers: POI_HEADERS
            });
            const body = await res.json();
            expect(body).toHaveProperty('success');
        });
    });

    // -------------------------------------------------------------------------
    // Query parameter validation
    // -------------------------------------------------------------------------

    describe('Query Parameter Validation', () => {
        it('should reject negative page number', async () => {
            const res = await app.request(`${BASE}?page=-1`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(400);
            expect(mockSearch).not.toHaveBeenCalled();
        });

        it('should accept a valid type filter without error', async () => {
            const res = await app.request(`${BASE}?page=1&pageSize=10&type=BEACH`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
            expect(mockSearch.mock.calls[0]?.[1]).toMatchObject({ type: 'BEACH' });
        });

        it('should reject an invalid type enum value', async () => {
            const res = await app.request(`${BASE}?type=NOT_A_REAL_TYPE`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(400);
            expect(mockSearch).not.toHaveBeenCalled();
        });

        // HOS-142 G-6: the proximity-search POI-picker autocomplete relies on
        // `q` (free-text) + `sortBy=displayWeight`/`isFeatured` (featured-first
        // ordering) actually reaching the search — accept them without a
        // validation error and forward them to the service.
        it('should accept a `q` free-text search param without a validation error', async () => {
            const res = await app.request(`${BASE}?page=1&pageSize=10&q=plaza`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
            expect(mockSearch.mock.calls[0]?.[1]).toMatchObject({ q: 'plaza' });
        });

        it('should accept sortBy=displayWeight&sortOrder=desc without a validation error', async () => {
            const res = await app.request(
                `${BASE}?page=1&pageSize=10&sortBy=displayWeight&sortOrder=desc`,
                {
                    method: 'GET',
                    headers: POI_HEADERS
                }
            );
            expect(res.status).toBe(200);
            expect(mockSearch.mock.calls[0]?.[1]).toMatchObject({
                sortBy: 'displayWeight',
                sortOrder: 'desc'
            });
        });

        it('should accept isFeatured=true without a validation error', async () => {
            const res = await app.request(`${BASE}?page=1&pageSize=10&isFeatured=true`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
            expect(mockSearch.mock.calls[0]?.[1]).toMatchObject({ isFeatured: true });
        });
    });

    // -------------------------------------------------------------------------
    // HTTP method restrictions
    // -------------------------------------------------------------------------

    describe('HTTP Method Restrictions', () => {
        it('should reject POST requests (no admin/protected tier — NG-5)', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { 'user-agent': 'vitest', 'content-type': 'application/json' },
                body: JSON.stringify({})
            });
            expect(res.status).toBe(404);
        });
    });
});
