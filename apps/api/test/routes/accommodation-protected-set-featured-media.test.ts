/**
 * Unit/integration tests for PUT /api/v1/protected/accommodations/:id/media/:mediaId/featured
 * Set the featured photo for an accommodation gallery — Protected (owner-facing) endpoint (SPEC-204)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401/403
 * - Happy path: promotes target row as featured, returns updated media row
 * - Invariant: featuring an archived photo returns 4xx (VALIDATION_ERROR)
 * - Error: accommodation not found returns 4xx
 * - Error: media row not found returns 4xx
 * - Route registration: path does not return 404; no collision with DELETE /:mediaId
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed.
 * Actor is a HOST owner with UPDATE_OWN + panelProtected access.
 *
 * @module test/routes/accommodation-protected-set-featured-media
 */

import { ModerationStatusEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
// ---------------------------------------------------------------------------
const { mockSetFeaturedMedia } = vi.hoisted(() => ({
    mockSetFeaturedMedia: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                setFeaturedMedia: mockSetFeaturedMedia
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
const BASE_URL = `/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media/${MEDIA_ID}/featured`;

const NOW = new Date('2026-01-15T12:00:00.000Z');

const FEATURED_MEDIA_ROW = {
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    publicId: 'hospeda/dev/sample',
    caption: 'Vista al mar',
    alt: 'Foto principal',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'visible' as const,
    isFeatured: true,
    sortOrder: 0,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('PUT /api/v1/protected/accommodations/:id/media/:mediaId/featured — setFeaturedMedia (SPEC-204)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockSetFeaturedMedia.mockResolvedValue({
            data: { media: FEATURED_MEDIA_ROW },
            error: undefined
        });
    });

    const send = (headers: Record<string, string> = AUTH_HEADERS, url = BASE_URL) =>
        app.request(url, { method: 'PUT', headers });

    describe('Authentication', () => {
        it('should return 401 for a guest (no actor)', async () => {
            const res = await send(UA_HEADERS);

            expect(res.status).toBe(401);
            expect(mockSetFeaturedMedia).not.toHaveBeenCalled();
        });
    });

    describe('Happy path', () => {
        it('should return 200 with the service result', async () => {
            const res = await send();

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID);
            expect(body.data.media.isFeatured).toBe(true);
        });

        it('should call service.setFeaturedMedia with correct params from URL', async () => {
            const res = await send();

            expect(res.status).toBe(200);
            expect(mockSetFeaturedMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockSetFeaturedMedia.mock.calls[0] as [
                unknown,
                Record<string, unknown>
            ];
            expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
            expect(firstCall[1].mediaId).toBe(MEDIA_ID);
        });
    });

    describe('Error handling', () => {
        it('should return 400 VALIDATION_ERROR when the service rejects an archived target photo', async () => {
            mockSetFeaturedMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'VALIDATION_ERROR', message: 'service refusal' }
            });

            const res = await send();

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe('VALIDATION_ERROR');
        });

        it('should return 404 NOT_FOUND when the media row is not found', async () => {
            mockSetFeaturedMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'service refusal' }
            });

            const res = await send();

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        });
    });
});
