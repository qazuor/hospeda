/**
 * Tests for GET /api/v1/public/venues/:id
 *
 * Covers: route registration, public access, 404 for hidden/missing listings,
 * UUID validation, and response shape.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetById } = vi.hoisted(() => ({ mockGetById: vi.fn() }));

// The route builds its own `VenueService`; this stand-in answers `getById`.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    VenueService: class {
        getById = mockGetById;
    }
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/venues';
const VALID_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const INVALID_UUID = 'not-a-uuid';

describe('GET /api/v1/public/venues/:id', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockGetById.mockReset();
        // A listing that is not publicly visible reaches the route as `data: null`.
        mockGetById.mockResolvedValue({ data: null });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 200 with null data when the listing is not publicly visible', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data).toBeNull();
            expect(mockGetById).toHaveBeenCalledWith(expect.anything(), VALID_UUID);
        });
    });

    // -------------------------------------------------------------------------
    // Public access
    // -------------------------------------------------------------------------

    describe('Public Access', () => {
        it('should not require authentication', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(200);
        });
    });

    // -------------------------------------------------------------------------
    // UUID validation
    // -------------------------------------------------------------------------

    describe('Not found', () => {
        it('answers 404 NOT_FOUND when the service reports the listing missing', async () => {
            mockGetById.mockResolvedValue({
                error: { code: 'NOT_FOUND', message: 'Venue not found' }
            });

            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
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
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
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
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            const body = await res.json();
            expect(body).toHaveProperty('success');
        });
    });

    // -------------------------------------------------------------------------
    // HTTP method restrictions
    // -------------------------------------------------------------------------

    describe('HTTP Method Restrictions', () => {
        it('should reject DELETE requests', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'DELETE',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(404);
        });
    });
});
