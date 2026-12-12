/**
 * Tests for GET /api/v1/public/points-of-interest/slug/:slug
 *
 * Covers: route registration, public access, underscore-slug format
 * acceptance (HOS-113 slugs are the i18n key and allow underscores, unlike
 * attraction's hyphen-only slugs), and response shape. Mirrors
 * `test/routes/venue/public/getBySlug.test.ts`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetBySlug } = vi.hoisted(() => ({ mockGetBySlug: vi.fn() }));

// The route builds its own `PointOfInterestService`; this stand-in answers `getBySlug`.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    PointOfInterestService: class {
        getBySlug = mockGetBySlug;
    }
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { POI_HEADERS, POI_ROW } from '../poi-route-fixtures';

const BASE = '/api/v1/public/points-of-interest/slug';

describe('GET /api/v1/public/points-of-interest/slug/:slug', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockGetBySlug.mockReset();
        mockGetBySlug.mockResolvedValue({ data: POI_ROW });
    });

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    describe('Route Registration', () => {
        it('answers 200 with the point of interest', async () => {
            const res = await app.request(`${BASE}/some_test_slug`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.slug).toBe('plaza_ramirez');
            expect(mockGetBySlug).toHaveBeenCalledWith(expect.anything(), 'some_test_slug');
        });
    });

    // -------------------------------------------------------------------------
    // Public access
    // -------------------------------------------------------------------------

    describe('Public Access', () => {
        it('should not require authentication', async () => {
            const res = await app.request(`${BASE}/any_slug`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
        });
    });

    // -------------------------------------------------------------------------
    // Slug format (underscore-inclusive — HOS-113 OQ-2)
    // -------------------------------------------------------------------------

    describe('Slug Format', () => {
        it('should answer 400 for a slug with an uppercase letter', async () => {
            const res = await app.request(`${BASE}/Bad_Slug`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(400);
            expect(mockGetBySlug).not.toHaveBeenCalled();
        });

        it('should accept underscore-separated slugs', async () => {
            const res = await app.request(`${BASE}/playa_banco_pelay`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
        });

        it('should accept hyphenated slugs', async () => {
            const res = await app.request(`${BASE}/some-poi-slug`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            expect(res.status).toBe(200);
        });

        it('should accept single-word slugs', async () => {
            const res = await app.request(`${BASE}/autodromo`, {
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
            const res = await app.request(`${BASE}/test_slug`, {
                method: 'GET',
                headers: POI_HEADERS
            });
            const body = await res.json();
            expect(body).toHaveProperty('success');
        });
    });
});
