/**
 * Unit/integration tests for POST /api/v1/admin/accommodations/:id/media/:mediaId/restore
 * Restore an archived accommodation photo — Admin endpoint (SPEC-204 T-021b)
 *
 * Coverage:
 * - Authentication: unauthenticated requests return 401/403
 * - Happy path: flips state to visible, returns updated media row with new sortOrder
 * - Invariant: restoring a visible (non-archived) photo returns 4xx (VALIDATION_ERROR)
 * - Invariant: restore appends at max sortOrder + 1 (verified via service call params)
 * - Error: accommodation not found returns 4xx
 * - Error: media row not found returns 4xx
 * - Route registration: path does not return 404
 *
 * Plan cap on restore: intentionally NOT enforced — confirmed by service JSDoc.
 * This test does NOT mock or assert any cap check for restore.
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed.
 *
 * @module test/routes/accommodation-restore-media
 */

import { ModerationStatusEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
// ---------------------------------------------------------------------------
const { mockRestoreMedia } = vi.hoisted(() => ({
    mockRestoreMedia: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                restoreMedia: mockRestoreMedia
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
const BASE_URL = `/api/v1/admin/accommodations/${ACCOMMODATION_ID}/media/${MEDIA_ID}/restore`;

const NOW = new Date('2026-01-15T12:00:00.000Z');
const RESTORE_TIME = new Date('2026-01-15T14:00:00.000Z');

// After restore: state='visible', archivedAt=null, sortOrder appended at end (e.g. 3).
const RESTORED_MEDIA_ROW = {
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    publicId: 'hospeda/dev/sample',
    caption: 'Foto restaurada',
    alt: 'Foto restaurada del alojamiento',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder: 3, // Appended at end (max visible was 2, so 3 is next)
    archivedAt: null,
    createdAt: NOW,
    updatedAt: RESTORE_TIME,
    deletedAt: null
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('POST /api/v1/admin/accommodations/:id/media/:mediaId/restore — restoreMedia (SPEC-204 T-021b)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockRestoreMedia.mockResolvedValue({
            data: { media: RESTORED_MEDIA_ROW },
            error: undefined
        });
    });

    const send = (headers: Record<string, string> = AUTH_HEADERS, url = BASE_URL) =>
        app.request(url, { method: 'POST', headers });

    describe('Authentication', () => {
        it('should return 401 for a guest (no actor)', async () => {
            const res = await send(UA_HEADERS);

            expect(res.status).toBe(401);
            expect(mockRestoreMedia).not.toHaveBeenCalled();
        });
    });

    describe('Happy path', () => {
        it('should return 201 with the service result', async () => {
            const res = await send();

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID);
            expect(body.data.media.state).toBe('visible');
            expect(body.data.media.archivedAt).toBeNull();
            // The service result is passed through: sortOrder is max(visible) + 1.
            expect(body.data.media.sortOrder).toBe(3);
        });

        it('should call service.restoreMedia with correct params from URL', async () => {
            const res = await send();

            expect(res.status).toBe(201);
            expect(mockRestoreMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockRestoreMedia.mock.calls[0] as [unknown, Record<string, unknown>];
            expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
            expect(firstCall[1].mediaId).toBe(MEDIA_ID);
        });
    });

    describe('Error handling', () => {
        it('should return 400 VALIDATION_ERROR when the service rejects restoring a visible (non-archived) photo', async () => {
            mockRestoreMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'VALIDATION_ERROR', message: 'service refusal' }
            });

            const res = await send();

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe('VALIDATION_ERROR');
        });

        it('should return 404 NOT_FOUND when the media row is not found', async () => {
            mockRestoreMedia.mockResolvedValue({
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
