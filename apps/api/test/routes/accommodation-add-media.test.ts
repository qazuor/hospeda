/**
 * Unit/integration tests for POST /api/v1/admin/accommodations/:id/media
 * Add a photo to an accommodation gallery — Admin endpoint (SPEC-204)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401
 * - Happy path: photo inserted, sortOrder appended, media row returned
 * - Error: accommodation not found returns 404
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed.
 * `@repo/db` (accommodationMediaModel.findByAccommodation) is mocked so the
 * plan cap check does not need a real DB. The actor is mocked to be an admin
 * with `ACCOMMODATION_UPDATE_ANY`, bypassing the per-plan cap enforcement
 * (same semantics as the upload route for admin actors).
 *
 * @module test/routes/accommodation-add-media
 */

import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks — vi.hoisted() ensures variables are available before vi.mock()
// factory functions execute (vitest hoists vi.mock() calls to the top of the
// file, so plain `const` declarations are NOT yet initialized at that point).
// ---------------------------------------------------------------------------

const { mockAddMedia, mockGetById, mockFindByAccommodation } = vi.hoisted(() => ({
    mockAddMedia: vi.fn(),
    mockGetById: vi.fn(),
    mockFindByAccommodation: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                addMedia: mockAddMedia,
                getById: mockGetById
            };
        })
    };
});

// Mock accommodationMediaModel so the plan cap check doesn't need a real DB.
vi.mock('@repo/db', async () => {
    const actual = await vi.importActual<typeof import('@repo/db')>('@repo/db');
    return {
        ...actual,
        accommodationMediaModel: {
            findByAccommodation: mockFindByAccommodation
        }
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
// Import app AFTER mocks are set up
// ---------------------------------------------------------------------------
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';
import {
    ACCOMMODATION_ID,
    actorHeaders,
    MEDIA_ID,
    UA_HEADERS
} from './accommodation/accommodation-route-fixtures';

/** An admin-panel actor who may update any accommodation. */
const ADMIN_HEADERS = actorHeaders({
    role: 'ADMIN',
    permissions: ['access.panelAdmin', 'access.apiAdmin', 'accommodation.update.any'],
    json: true
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const BASE_URL = `/api/v1/admin/accommodations/${ACCOMMODATION_ID}/media`;

const VALID_BODY = {
    url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    publicId: 'hospeda/dev/sample',
    caption: 'Vista al mar',
    alt: 'Foto del frente del alojamiento'
};

const NOW = new Date('2026-01-15T12:00:00.000Z');

const CREATED_MEDIA_ROW = {
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: VALID_BODY.url,
    publicId: VALID_BODY.publicId,
    caption: VALID_BODY.caption,
    alt: VALID_BODY.alt,
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.PENDING,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder: 0,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
};

const ACCOMMODATION_STUB = {
    id: ACCOMMODATION_ID,
    ownerId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('POST /api/v1/admin/accommodations/:id/media — addMedia (SPEC-204)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();

        mockGetById.mockResolvedValue({ data: ACCOMMODATION_STUB, error: undefined });
        mockFindByAccommodation.mockResolvedValue({ items: [], total: 0 });
        mockAddMedia.mockResolvedValue({ data: { media: CREATED_MEDIA_ROW }, error: undefined });
    });

    const post = (headers: Record<string, string>, url = BASE_URL) =>
        app.request(url, { method: 'POST', headers, body: JSON.stringify(VALID_BODY) });

    describe('Authentication', () => {
        it('should return 401 for a guest (no actor)', async () => {
            const res = await post({ ...UA_HEADERS, 'content-type': 'application/json' });

            expect(res.status).toBe(401);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });

        it('should return 403 for a USER without admin-panel access', async () => {
            const res = await post(actorHeaders({ role: 'USER', json: true }));

            expect(res.status).toBe(403);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });
    });

    describe('Happy path', () => {
        it('should return 201 with the created media row', async () => {
            const res = await post(ADMIN_HEADERS);

            expect(res.status).toBe(201);
            const body = await res.json();
            // Standard envelope: { success: true, data: { media: {...} }, metadata: {...} }
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID);
            expect(body.data.media.accommodationId).toBe(ACCOMMODATION_ID);
            expect(body.data.media.url).toBe(VALID_BODY.url);
            expect(body.data.media.state).toBe('visible');
            expect(body.data.media.isFeatured).toBe(false);
            expect(body.data.media.sortOrder).toBe(0);
        });

        it('should call service.addMedia with accommodationId from URL param', async () => {
            const res = await post(ADMIN_HEADERS);

            expect(res.status).toBe(201);
            expect(mockAddMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockAddMedia.mock.calls[0] as [
                unknown,
                { accommodationId: string; media: { url: string } }
            ];
            expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
            expect(firstCall[1].media.url).toBe(VALID_BODY.url);
        });
    });

    describe('Error handling', () => {
        it('should return 404 NOT_FOUND when the accommodation is not found', async () => {
            mockGetById.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
            });

            const res = await post(ADMIN_HEADERS);

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });

        it('should return 400 when the body is not a valid media payload', async () => {
            const res = await app.request(BASE_URL, {
                method: 'POST',
                headers: ADMIN_HEADERS,
                body: JSON.stringify({ url: 'not-a-url' })
            });

            expect(res.status).toBe(400);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });

        it('should return 400 when the id is not a UUID', async () => {
            const res = await post(ADMIN_HEADERS, '/api/v1/admin/accommodations/not-a-uuid/media');

            expect(res.status).toBe(400);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });
    });
});
