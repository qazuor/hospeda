/**
 * Tests for GET /api/v1/public/venues/slug/:slug
 *
 * Covers: route registration, public access, slug format acceptance, and
 * response shape.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/venues/slug';

// ---------------------------------------------------------------------------
// HOS-117 T-022 — GONE (410) regression: a soft-deleted venue listing
// must be deindexed via HTTP 410, distinct from a genuinely-nonexistent slug
// (404). The service is replaced by a stand-in; the real route + error-handling
// middleware (handleRouteError / ERROR_CODE_TO_HTTP) still runs, so this asserts
// the real GONE -> 410 wiring, not just the service-level throw.
// ---------------------------------------------------------------------------
const GONE_SLUG = 'hos-117-soft-deleted-venue';

const { mockGetBySlug } = vi.hoisted(() => ({ mockGetBySlug: vi.fn() }));

// The route builds its own `VenueService`; this stand-in answers `getBySlug`.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    VenueService: class {
        getBySlug = mockGetBySlug;
    }
}));

describe('GET /api/v1/public/venues/slug/:slug', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockGetBySlug.mockReset();
        // A slug that resolves to no publicly visible listing reaches the route as `data: null`.
        mockGetBySlug.mockResolvedValue({ data: null });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 200 with null data when no listing is publicly visible', async () => {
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
    // Slug format
    // -------------------------------------------------------------------------

    describe('Slug Format', () => {
        it('should accept hyphenated slugs', async () => {
            const res = await app.request(`${BASE}/la-parrilla-del-centro`, {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(200);
        });

        it('should accept single-word slugs', async () => {
            const res = await app.request(`${BASE}/parrilla`, {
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
    // Soft-delete GONE (410) — HOS-117 T-022
    // -------------------------------------------------------------------------

    describe('Soft-deleted venue (GONE)', () => {
        it('returns 410 when the service reports GONE for a soft-deleted slug', async () => {
            mockGetBySlug.mockResolvedValue({
                error: { code: ServiceErrorCode.GONE, message: 'Venue is gone' }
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
