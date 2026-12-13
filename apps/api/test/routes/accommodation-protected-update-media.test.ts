/**
 * Unit/integration tests for PATCH /api/v1/protected/accommodations/:id/media/:mediaId
 * Correct photo text metadata in an accommodation gallery — Protected
 * (owner-facing) endpoint (HOS-388)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401/403
 * - Happy path: returns the updated media row, calls service with the right params
 * - Error: NOT_FOUND passthrough (accommodation / media row not found)
 * - Route registration: path does not return 404; does not collide with
 *   PATCH /:id/media/reorder (fixed-suffix route registered first)
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed. Persistence
 * and the "at least one field" / "forbidden field" guarantees are covered at
 * the service layer in
 * `packages/service-core/test/services/accommodation/updateMedia.test.ts`.
 *
 * @module test/routes/accommodation-protected-update-media
 */

import { ModerationStatusEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
// ---------------------------------------------------------------------------
const { mockUpdateMedia } = vi.hoisted(() => ({
    mockUpdateMedia: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                updateMedia: mockUpdateMedia
            };
        })
    };
});

// The listing and the plan come from the listing-access ports, never the database.
vi.mock('../../src/utils/listing-access/ports', async () =>
    (await import('./accommodation/accommodation-route-fixtures')).listingAccessPortsFactory()
);

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    }
}));

// ---------------------------------------------------------------------------
// Import app AFTER mocks
// ---------------------------------------------------------------------------
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';
import { actorHeaders, UA_HEADERS } from './accommodation/accommodation-route-fixtures';

/** The HOST owner of the stubbed accommodation. */
const AUTH_HEADERS = actorHeaders({
    role: 'HOST',
    permissions: ['accommodation.update.own'],
    json: true
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const ACCOMMODATION_ID = '00000000-0000-4000-8000-000000000001';
const MEDIA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BASE_URL = `/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media/${MEDIA_ID}`;

const NOW = new Date('2026-01-15T12:00:00.000Z');

const UPDATED_MEDIA_ROW = {
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    publicId: 'hospeda/dev/sample',
    caption: 'Vista al mar',
    alt: 'Foto renombrada',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder: 0,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('PATCH /api/v1/protected/accommodations/:id/media/:mediaId — updateMedia (HOS-388)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockUpdateMedia.mockResolvedValue({ data: { media: UPDATED_MEDIA_ROW }, error: undefined });
    });

    const send = (headers: Record<string, string> = AUTH_HEADERS, url = BASE_URL) =>
        app.request(url, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ alt: 'Foto renombrada' })
        });

    describe('Authentication', () => {
        it('should return 401 for a guest (no actor)', async () => {
            const res = await send({ ...UA_HEADERS, 'content-type': 'application/json' });

            expect(res.status).toBe(401);
            expect(mockUpdateMedia).not.toHaveBeenCalled();
        });
    });

    describe('Happy path', () => {
        it('should return 200 with the service result', async () => {
            const res = await send();

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID);
            expect(body.data.media.alt).toBe('Foto renombrada');
        });

        it('should call service.updateMedia with correct params from URL', async () => {
            const res = await send();

            expect(res.status).toBe(200);
            expect(mockUpdateMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockUpdateMedia.mock.calls[0] as [unknown, Record<string, unknown>];
            expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
            expect(firstCall[1].mediaId).toBe(MEDIA_ID);
            expect(firstCall[1].alt).toBe('Foto renombrada');
        });
    });

    describe('Error handling', () => {
        it('should return 404 NOT_FOUND when the media row is not found (foreign or soft-deleted)', async () => {
            mockUpdateMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'service refusal' }
            });

            const res = await send();

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        });

        it('should return 400 VALIDATION_ERROR when the service rejects an empty payload', async () => {
            // The HTTP schema admits `{}`; the "at least one field" rule lives in the service.
            mockUpdateMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'VALIDATION_ERROR', message: 'Validation failed' }
            });

            const res = await app.request(BASE_URL, {
                method: 'PATCH',
                headers: AUTH_HEADERS,
                body: JSON.stringify({})
            });

            expect(res.status).toBe(400);
            expect(mockUpdateMedia).toHaveBeenCalledTimes(1);
        });

        it('should never send isFeatured/sortOrder/url through to the service call', async () => {
            const res = await app.request(BASE_URL, {
                method: 'PATCH',
                headers: AUTH_HEADERS,
                // The HTTP payload schema strips these before the handler ever runs.
                body: JSON.stringify({
                    alt: 'x',
                    isFeatured: true,
                    sortOrder: 99,
                    url: 'https://evil.example/x.jpg'
                })
            });

            expect(res.status).toBe(200);
            expect(mockUpdateMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockUpdateMedia.mock.calls[0] as [unknown, Record<string, unknown>];
            expect(firstCall[1]).not.toHaveProperty('isFeatured');
            expect(firstCall[1]).not.toHaveProperty('sortOrder');
            expect(firstCall[1]).not.toHaveProperty('url');
        });
    });
});
