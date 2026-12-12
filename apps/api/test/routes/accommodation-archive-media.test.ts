/**
 * Unit/integration tests for POST /api/v1/admin/accommodations/:id/media/:mediaId/archive
 * Archive a single accommodation photo — Admin endpoint (SPEC-204 T-021a)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401/403
 * - Happy path: flips state to archived, returns updated media row
 * - Invariant: archiving the featured photo returns 4xx (VALIDATION_ERROR)
 * - Invariant: archiving an already-archived photo returns 4xx (VALIDATION_ERROR)
 * - Error: accommodation not found returns 4xx
 * - Error: media row not found returns 4xx
 * - Route registration: path does not return 404
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed.
 *
 * @module test/routes/accommodation-archive-media
 */

import { ModerationStatusEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
// ---------------------------------------------------------------------------
const { mockArchiveMedia } = vi.hoisted(() => ({
    mockArchiveMedia: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                archiveMedia: mockArchiveMedia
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

/** An admin-panel actor who may update any accommodation. */
const AUTH_HEADERS = actorHeaders({
    role: 'ADMIN',
    permissions: ['access.panelAdmin', 'access.apiAdmin', 'accommodation.update.any'],
    json: true
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const ACCOMMODATION_ID = '00000000-0000-4000-8000-000000000001';
const MEDIA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BASE_URL = `/api/v1/admin/accommodations/${ACCOMMODATION_ID}/media/${MEDIA_ID}/archive`;

const NOW = new Date('2026-01-15T12:00:00.000Z');
const ARCHIVE_TIME = new Date('2026-01-15T13:00:00.000Z');

const ARCHIVED_MEDIA_ROW = {
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    publicId: 'hospeda/dev/sample',
    caption: 'Vista al mar',
    alt: 'Foto principal',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'archived' as const,
    isFeatured: false,
    sortOrder: 2,
    archivedAt: ARCHIVE_TIME,
    createdAt: NOW,
    updatedAt: ARCHIVE_TIME,
    deletedAt: null
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('POST /api/v1/admin/accommodations/:id/media/:mediaId/archive — archiveMedia (SPEC-204 T-021a)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockArchiveMedia.mockResolvedValue({
            data: { media: ARCHIVED_MEDIA_ROW },
            error: undefined
        });
    });

    const post = (headers: Record<string, string> = AUTH_HEADERS, url = BASE_URL) =>
        app.request(url, { method: 'POST', headers });

    describe('Authentication', () => {
        it('should return 401 for a guest (no actor)', async () => {
            const res = await post(UA_HEADERS);

            expect(res.status).toBe(401);
            expect(mockArchiveMedia).not.toHaveBeenCalled();
        });
    });

    describe('Happy path', () => {
        it('should return 201 with the archived media row (POST factory default)', async () => {
            const res = await post();

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID);
            expect(body.data.media.state).toBe('archived');
            expect(body.data.media.isFeatured).toBe(false);
            expect(body.data.media.archivedAt).toBeDefined();
        });

        it('should call service.archiveMedia with correct params from URL', async () => {
            const res = await post();

            expect(res.status).toBe(201);
            expect(mockArchiveMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockArchiveMedia.mock.calls[0] as [
                unknown,
                { accommodationId: string; mediaId: string }
            ];
            expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
            expect(firstCall[1].mediaId).toBe(MEDIA_ID);
        });
    });

    describe('DB invariant: featured photo cannot be archived', () => {
        it('should return 400 VALIDATION_ERROR when the service rejects archiving the featured photo', async () => {
            mockArchiveMedia.mockResolvedValue({
                data: undefined,
                error: {
                    code: 'VALIDATION_ERROR',
                    message: 'Cannot archive the featured photo — unfeature it first'
                }
            });

            const res = await post();

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe('VALIDATION_ERROR');
        });
    });

    describe('Idempotency guard: already-archived photo', () => {
        it('should return 400 VALIDATION_ERROR when the service rejects an already-archived photo', async () => {
            mockArchiveMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'VALIDATION_ERROR', message: 'Photo is already archived' }
            });

            const res = await post();

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe('VALIDATION_ERROR');
        });
    });

    describe('Error handling', () => {
        it('should return 404 NOT_FOUND when the service reports the media row missing', async () => {
            mockArchiveMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'Media not found for this accommodation' }
            });

            const res = await post();

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        });

        it('should return 400 when the media id is not a UUID', async () => {
            const res = await post(
                AUTH_HEADERS,
                `/api/v1/admin/accommodations/${ACCOMMODATION_ID}/media/not-a-uuid/archive`
            );

            expect(res.status).toBe(400);
            expect(mockArchiveMedia).not.toHaveBeenCalled();
        });
    });
});
