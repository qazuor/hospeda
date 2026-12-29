/**
 * Route tests for GET /api/v1/public/accommodations/slug/:slug
 *
 * The extended getBySlug route that JOINs owner, amenities, features, and FAQs. The service
 * is a hoisted mock and the related-data reads (`getDb()`) answer empty, so the handler runs
 * end to end without a database. The paid-field projection and the hosted-video resolver have
 * their own suites and are replaced here.
 *
 * HOS-117 T-022 — GONE (410) regression: a soft-deleted accommodation must be deindexed via
 * HTTP 410, distinct from a genuinely-nonexistent slug (404). The real route and the
 * error-handling middleware (handleRouteError / ERROR_CODE_TO_HTTP) still run, so this asserts
 * the real GONE -> 410 wiring, not just the service-level throw.
 */

import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetBySlug } = vi.hoisted(() => ({ mockGetBySlug: vi.fn() }));

// The suite-wide `AccommodationService` mock never answers `getBySlug` with a row, and its
// `ServiceError` differs from the one the error mapper checks with `instanceof`; align both
// (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AccommodationService: vi.fn().mockImplementation(function () {
        return { getBySlug: mockGetBySlug };
    })
}));

// Related-data reads (owner, amenities, features, FAQs) answer no rows.
vi.mock('@repo/db', async () => ({
    ...(await import('../../../helpers/mocks/db-mock')).createDbMock(),
    ...(await import('../../accommodation/route-db-stubs')).createEmptyReadDbStub()
}));

vi.mock('../../../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodationPage: async ({ listings }: { listings: readonly unknown[] }) => ({
        items: listings,
        aiChatByOwner: new Map(),
        unitPhotoCapByOwner: new Map()
    })
}));
vi.mock('../../../../src/utils/accommodation-video/public-hosted-video', () => ({
    resolvePublicHostedVideo: async () => undefined
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/accommodations/slug';
const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };
const GONE_SLUG = 'hos-117-soft-deleted-accommodation';

const ACCOMMODATION = {
    id: '123e4567-e89b-42d3-a456-426614174000',
    slug: 'cabin-retiro-soleado',
    name: 'Cabin Retiro Soleado',
    type: 'CABIN',
    summary: 'A short summary for testing purposes here.',
    description:
        'A longer description that satisfies the minimum length requirement for accommodation.',
    featuredByEntitlement: false,
    destinationId: '123e4567-e89b-42d3-a456-426614174001',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
};

describe('GET /api/v1/public/accommodations/slug/:slug', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        vi.clearAllMocks();
        mockGetBySlug.mockResolvedValue({ data: ACCOMMODATION, error: undefined });
    });

    describe('Public access', () => {
        it('should answer 200 without authentication and ask the service as a guest', async () => {
            const res = await app.request(`${BASE}/cabin-retiro-soleado`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            expect(mockGetBySlug).toHaveBeenCalledTimes(1);
            expect(mockGetBySlug.mock.calls[0]?.[1]).toBe('cabin-retiro-soleado');
        });
    });

    describe('Response shape', () => {
        it('should return the accommodation with success and metadata', async () => {
            const res = await app.request(`${BASE}/cabin-retiro-soleado`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.slug).toBe('cabin-retiro-soleado');
            expect(body.metadata).toHaveProperty('timestamp');
        });

        it('should not emit related collections when the database holds none', async () => {
            const res = await app.request(`${BASE}/cabin-retiro-soleado`, {
                method: 'GET',
                headers: HEADERS
            });

            const body = await res.json();
            expect(body.data).not.toHaveProperty('amenities');
            expect(body.data).not.toHaveProperty('features');
            expect(body.data).not.toHaveProperty('faqs');
        });
    });

    describe('Slug validation', () => {
        it.each(['cabin-retiro-soleado', 'resort'])('should accept the slug %s', async (slug) => {
            const res = await app.request(`${BASE}/${slug}`, { method: 'GET', headers: HEADERS });

            expect(res.status).toBe(200);
            expect(mockGetBySlug.mock.calls[0]?.[1]).toBe(slug);
        });

        it('should answer 400 for an empty slug (the path falls through to /:id, and "slug" is not a UUID)', async () => {
            const res = await app.request(`${BASE}/`, { method: 'GET', headers: HEADERS });

            expect(res.status).toBe(400);
            expect(mockGetBySlug).not.toHaveBeenCalled();
        });
    });

    describe('HTTP method restrictions', () => {
        it.each(['POST', 'DELETE'])('should reject %s requests with 404', async (method) => {
            const res = await app.request(`${BASE}/test-slug`, { method, headers: HEADERS });

            expect(res.status).toBe(404);
            expect(mockGetBySlug).not.toHaveBeenCalled();
        });
    });

    describe('Missing and soft-deleted accommodation', () => {
        it('returns 404 NOT_FOUND when the service reports the slug missing', async () => {
            mockGetBySlug.mockResolvedValue({
                data: undefined,
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'Accommodation not found' }
            });

            const res = await app.request(`${BASE}/unknown-slug`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(404);
            const body = (await res.json()) as { success: boolean; error?: { code: string } };
            expect(body.success).toBe(false);
            expect(body.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('returns 410 when the service reports GONE for a soft-deleted slug', async () => {
            mockGetBySlug.mockResolvedValue({
                data: undefined,
                error: { code: ServiceErrorCode.GONE, message: 'Accommodation is gone' }
            });

            const res = await app.request(`${BASE}/${GONE_SLUG}`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(410);
            const body = (await res.json()) as { success: boolean; error?: { code: string } };
            expect(body.success).toBe(false);
            expect(body.error?.code).toBe(ServiceErrorCode.GONE);
        });
    });
});
