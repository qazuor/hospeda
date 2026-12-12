/**
 * Integration tests for GET /api/v1/public/posts/slug/:slug
 *
 * Mirrors the accommodation/venue public getBySlug route test pattern
 * (route registration, public access, response shape, HTTP method
 * restrictions), plus the HOS-117 T-022 GONE (410) regression: a
 * soft-deleted post must be deindexed via HTTP 410, distinct from a
 * genuinely-nonexistent slug (404).
 */

import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/posts/slug';

const { mockGetBySlug } = vi.hoisted(() => ({ mockGetBySlug: vi.fn() }));

// HOS-117 T-022 — the route builds its own `PostService`; this stand-in answers `getBySlug`, so
// the real route + error-handling middleware (handleRouteError / ERROR_CODE_TO_HTTP) still run and
// the GONE -> 410 wiring is asserted for real, not just the service-level throw.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    PostService: class {
        getBySlug = mockGetBySlug;
    }
}));

const GONE_SLUG = 'hos-117-soft-deleted-post';

describe('GET /api/v1/public/posts/slug/:slug', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockGetBySlug.mockReset();
        mockGetBySlug.mockResolvedValue({ data: null });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 200 with null data when no post is publicly visible', async () => {
            const res = await app.request(`${BASE}/some-test-slug`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data).toBeNull();
            expect(mockGetBySlug).toHaveBeenCalledWith(expect.anything(), 'some-test-slug');
        });
    });

    // -------------------------------------------------------------------------
    // Public access
    // -------------------------------------------------------------------------

    describe('Public Access', () => {
        it('should not require authentication', async () => {
            const res = await app.request(`${BASE}/any-slug`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(200);
        });
    });

    // -------------------------------------------------------------------------
    // Response shape
    // -------------------------------------------------------------------------

    describe('Response Shape', () => {
        it('should return JSON with success field', async () => {
            const res = await app.request(`${BASE}/test-slug`, {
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
        it('should reject POST requests', async () => {
            const res = await app.request(`${BASE}/test-slug`, {
                method: 'POST',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(404);
        });

        it('should reject DELETE requests', async () => {
            const res = await app.request(`${BASE}/test-slug`, {
                method: 'DELETE',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(404);
        });
    });

    // -------------------------------------------------------------------------
    // Soft-delete GONE (410) — HOS-117 T-022
    // -------------------------------------------------------------------------

    describe('Soft-deleted post (GONE)', () => {
        it('returns 410 when the service reports GONE for a soft-deleted slug', async () => {
            mockGetBySlug.mockResolvedValue({
                error: { code: ServiceErrorCode.GONE, message: 'Post is gone' }
            });

            const res = await app.request(`${BASE}/${GONE_SLUG}`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });

            expect(res.status).toBe(410);
            const body = (await res.json()) as { success: boolean; error?: { code: string } };
            expect(body.success).toBe(false);
            expect(body.error?.code).toBe(ServiceErrorCode.GONE);
        });
    });
});
