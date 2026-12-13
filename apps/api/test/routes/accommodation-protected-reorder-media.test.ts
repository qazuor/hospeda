/**
 * Unit/integration tests for PATCH /api/v1/protected/accommodations/:id/media/reorder
 * Reorder gallery photos — Protected (owner-facing) endpoint (SPEC-204)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401/403
 * - Happy path: returns reordered media list
 * - Error: accommodation not found returns 4xx
 * - Error: orderedIds set mismatch returns 4xx (VALIDATION_ERROR)
 * - Error: empty orderedIds returns 400 (Zod validation)
 * - Route registration: path should not return 404
 * - Route ordering: "reorder" path is not confused with /:mediaId
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed.
 * Actor is a HOST owner with UPDATE_OWN. requireEntitlement is passed via
 * the injected `userEntitlements` context set in the test environment.
 *
 * @module test/routes/accommodation-protected-reorder-media
 */

import { ModerationStatusEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
// ---------------------------------------------------------------------------
const { mockReorderMedia } = vi.hoisted(() => ({
    mockReorderMedia: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                reorderMedia: mockReorderMedia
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
const MEDIA_ID_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
const MEDIA_ID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';
const BASE_URL = `/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media/reorder`;

const NOW = new Date('2026-01-15T12:00:00.000Z');

const buildMediaRow = (id: string, sortOrder: number) => ({
    id,
    accommodationId: ACCOMMODATION_ID,
    url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`,
    publicId: `hospeda/dev/${id}`,
    caption: 'Vista al mar',
    alt: 'Foto del alojamiento',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

// After reorder: MEDIA_ID_2 is first, MEDIA_ID_1 is second.
const REORDERED_LIST = [buildMediaRow(MEDIA_ID_2, 0), buildMediaRow(MEDIA_ID_1, 1)];

const VALID_BODY = { orderedIds: [MEDIA_ID_2, MEDIA_ID_1] };

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('PATCH /api/v1/protected/accommodations/:id/media/reorder — reorderMedia (SPEC-204)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockReorderMedia.mockResolvedValue({ data: { media: REORDERED_LIST }, error: undefined });
    });

    const send = (headers: Record<string, string> = AUTH_HEADERS, url = BASE_URL) =>
        app.request(url, { method: 'PATCH', headers, body: JSON.stringify(VALID_BODY) });

    describe('Authentication', () => {
        it('should return 401 for a guest (no actor)', async () => {
            const res = await send({ ...UA_HEADERS, 'content-type': 'application/json' });

            expect(res.status).toBe(401);
            expect(mockReorderMedia).not.toHaveBeenCalled();
        });
    });

    describe('Happy path', () => {
        it('should return 200 with the service result', async () => {
            const res = await send();

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media).toHaveLength(2);
            expect(body.data.media[0].id).toBe(MEDIA_ID_2);
            expect(body.data.media[0].sortOrder).toBe(0);
            expect(body.data.media[1].id).toBe(MEDIA_ID_1);
            expect(body.data.media[1].sortOrder).toBe(1);
        });

        it('should call service.reorderMedia with correct params from URL', async () => {
            const res = await send();

            expect(res.status).toBe(200);
            expect(mockReorderMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockReorderMedia.mock.calls[0] as [unknown, Record<string, unknown>];
            expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
            expect(firstCall[1].orderedIds).toEqual([MEDIA_ID_2, MEDIA_ID_1]);
        });
    });

    describe('Error handling', () => {
        it('should return 404 NOT_FOUND when the accommodation is not found', async () => {
            mockReorderMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'service refusal' }
            });

            const res = await send();

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        });

        it('should return 400 VALIDATION_ERROR when the orderedIds set does not match the visible rows', async () => {
            mockReorderMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'VALIDATION_ERROR', message: 'service refusal' }
            });

            const res = await send();

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe('VALIDATION_ERROR');
        });

        it('should return 400 when orderedIds is empty (Zod min(1) validation)', async () => {
            const res = await app.request(BASE_URL, {
                method: 'PATCH',
                headers: AUTH_HEADERS,
                body: JSON.stringify({ orderedIds: [] })
            });

            expect(res.status).toBe(400);
            expect(mockReorderMedia).not.toHaveBeenCalled();
        });

        it('should return 400 when orderedIds is missing from the body', async () => {
            const res = await app.request(BASE_URL, {
                method: 'PATCH',
                headers: AUTH_HEADERS,
                body: JSON.stringify({})
            });

            expect(res.status).toBe(400);
            expect(mockReorderMedia).not.toHaveBeenCalled();
        });
    });
});
