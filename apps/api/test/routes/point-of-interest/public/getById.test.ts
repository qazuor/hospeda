/**
 * Tests for GET /api/v1/public/points-of-interest/:id
 *
 * Covers: route registration, public access, UUID validation, and
 * response shape. Mirrors `test/routes/venue/public/getById.test.ts`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetById } = vi.hoisted(() => ({ mockGetById: vi.fn() }));

// The route builds its own `PointOfInterestService`; this stand-in answers `getById`.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    PointOfInterestService: class {
        getById = mockGetById;
    }
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { POI_HEADERS, POI_ID, POI_ROW } from '../poi-route-fixtures';

const BASE = '/api/v1/public/points-of-interest';
const VALID_UUID = POI_ID;
const INVALID_UUID = 'not-a-uuid';

describe('GET /api/v1/public/points-of-interest/:id', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockGetById.mockReset();
        mockGetById.mockResolvedValue({ data: POI_ROW });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 200 with the point of interest', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.id).toBe(VALID_UUID);
            // Fields outside the public schema never leave the route.
            expect(body.data).not.toHaveProperty('createdById');
            expect(body.data).not.toHaveProperty('lifecycleState');
        });
    });

    // -------------------------------------------------------------------------
    // Public access
    // -------------------------------------------------------------------------

    describe('Public Access', () => {
        it('should not require authentication', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
        });
    });

    // -------------------------------------------------------------------------
    // UUID validation
    // -------------------------------------------------------------------------

    describe('Not found', () => {
        it('answers 404 NOT_FOUND when the service reports the point of interest missing', async () => {
            mockGetById.mockResolvedValue({
                error: { code: 'NOT_FOUND', message: 'Point of interest not found' }
            });

            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: POI_HEADERS
            });

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        });
    });

    describe('UUID Validation', () => {
        it('should return 400 for invalid UUID', async () => {
            const res = await app.request(`${BASE}/${INVALID_UUID}`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(400);
            expect(mockGetById).not.toHaveBeenCalled();
        });
    });

    // -------------------------------------------------------------------------
    // Response shape
    // -------------------------------------------------------------------------

    describe('Response Shape', () => {
        it('should return JSON with success field', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            const body = await res.json();
            expect(body).toHaveProperty('success');
        });
    });

    // -------------------------------------------------------------------------
    // HTTP method restrictions
    // -------------------------------------------------------------------------

    describe('HTTP Method Restrictions', () => {
        it('should reject DELETE requests (no admin/protected tier — NG-5)', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'DELETE',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(404);
        });
    });
});
