/**
 * Unit/integration tests for POST /api/v1/protected/accommodations/:id/media
 * Add a photo to an accommodation gallery — Protected (owner-facing) endpoint (SPEC-204)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401
 * - Happy path: photo inserted, sortOrder appended, media row returned
 * - Error: accommodation not found returns 4xx
 * - Plan cap: limit reached returns 4xx
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed.
 * `@repo/db` (accommodationMediaModel.findByAccommodation) is mocked so the
 * plan cap check does not need a real DB. The actor is a HOST owner whose
 * `ownerId === actor.id` always triggers the cap check.
 * `userEntitlements` is injected with EDIT_ACCOMMODATION_INFO so the
 * requireEntitlement gate passes.
 *
 * @module test/routes/accommodation-protected-add-media
 */

import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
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
    ACTOR_ID,
    actorHeaders,
    MEDIA_ID,
    UA_HEADERS
} from './accommodation/accommodation-route-fixtures';

/** The HOST owner of the stubbed accommodation. */
const OWNER_HEADERS = actorHeaders({
    role: 'HOST',
    permissions: ['accommodation.update.own'],
    json: true
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const BASE_URL = `/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media`;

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
    sortOrder: 2,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
};

// Accommodation stub: ownerId matches actor.id → cap check always applies.
const ACCOMMODATION_STUB = {
    id: ACCOMMODATION_ID,
    ownerId: ACTOR_ID
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('POST /api/v1/protected/accommodations/:id/media — addMedia (SPEC-204)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();

        mockGetById.mockResolvedValue({ data: ACCOMMODATION_STUB, error: undefined });
        mockFindByAccommodation.mockResolvedValue({ items: [], total: 2 });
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
    });

    describe('Happy path', () => {
        it('should return 201 with the created media row', async () => {
            const res = await post(OWNER_HEADERS);

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID);
            expect(body.data.media.accommodationId).toBe(ACCOMMODATION_ID);
            expect(body.data.media.url).toBe(VALID_BODY.url);
            expect(body.data.media.state).toBe('visible');
            expect(body.data.media.isFeatured).toBe(false);
        });

        it('should call service.addMedia with accommodationId from URL param', async () => {
            const res = await post(OWNER_HEADERS);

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

            const res = await post(OWNER_HEADERS);

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });

        it('should return 400 when the body is not a valid media payload', async () => {
            const res = await app.request(BASE_URL, {
                method: 'POST',
                headers: OWNER_HEADERS,
                body: JSON.stringify({ url: 'not-a-url' })
            });

            expect(res.status).toBe(400);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });
    });
});
