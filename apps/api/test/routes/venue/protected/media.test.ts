/**
 * Tests for venue media routes — Protected tier (HOS-372).
 *
 * Covers:
 * - POST   /api/v1/protected/venues/:id/media
 * - GET    /api/v1/protected/venues/:id/media
 * - PATCH  /api/v1/protected/venues/:id/media/reorder
 * - PUT    /api/v1/protected/venues/:id/media/:mediaId/featured
 * - DELETE /api/v1/protected/venues/:id/media/:mediaId
 *
 * Testing strategy: mock the standalone `@repo/service-core` media helper
 * functions (addVenueMedia / removeVenueMedia / getVenueMedia /
 * reorderVenueMedia / setFeaturedVenueMedia) so no real DB is
 * needed, then exercise the routes via `initApp()` with the `x-mock-actor-*`
 * header triplet (see venue/admin/admin-venue.test.ts convention).
 *
 * @module test/routes/venue/protected/media
 */
import {
    LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL,
    ModerationStatusEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks — standalone media functions are module-level exports, not
// class methods, so they are mocked directly rather than via a class stub.
// ---------------------------------------------------------------------------
const {
    mockAddVenueMedia,
    mockRemoveVenueMedia,
    mockGetVenueMedia,
    mockReorderVenueMedia,
    mockSetFeaturedVenueMedia
} = vi.hoisted(() => ({
    mockAddVenueMedia: vi.fn(),
    mockRemoveVenueMedia: vi.fn(),
    mockGetVenueMedia: vi.fn(),
    mockReorderVenueMedia: vi.fn(),
    mockSetFeaturedVenueMedia: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        addVenueMedia: mockAddVenueMedia,
        removeVenueMedia: mockRemoveVenueMedia,
        getVenueMedia: mockGetVenueMedia,
        reorderVenueMedia: mockReorderVenueMedia,
        setFeaturedVenueMedia: mockSetFeaturedVenueMedia
    };
});

// The route runs the listing-access chain (HOS-2785). The ports are replaced so the owner
// (the mock actor) holds the listing, which is published, with the edit entitlement.
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: '33333333-3333-4333-8333-333333333333',
                publicationStatus: PublicationStatusEnum.PUBLISHED
            },
            ownerId: '33333333-3333-4333-8333-333333333333'
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.VENUE,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    { key: 'edit_venue_info', value: 1, strategy: 'MAX' },
                    {
                        key: LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL[VerticalEnum.VENUE],
                        value: 10,
                        strategy: 'MAX'
                    }
                ]
            })
    })
}));

// ---------------------------------------------------------------------------
// Import app AFTER mocks
// ---------------------------------------------------------------------------
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const VENUE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEDIA_ID_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
const MEDIA_ID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';
const BASE = `/api/v1/protected/venues/${VENUE_ID}/media`;

const NOW = new Date('2026-01-15T12:00:00.000Z');

const USER_AGENT = { 'user-agent': 'vitest' };
const OWNER_HEADERS = {
    ...USER_AGENT,
    'x-mock-actor-id': '33333333-3333-4333-8333-333333333333',
    'x-mock-actor-role': 'VENUE_OWNER',
    'x-mock-actor-permissions': JSON.stringify(['venue.editOwn'])
};

const buildMediaRow = (id: string, sortOrder: number) => ({
    id,
    venueId: VENUE_ID,
    url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`,
    publicId: `hospeda/dev/${id}`,
    caption: 'Plato principal',
    alt: 'Foto del plato',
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

describe('Venue media routes — Protected tier (HOS-372)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    // ── Service error mapping ──────────────────────────────────────────────
    //
    // NOT an authorization test. Authorization lives in
    // `checkVenueCanEditMedia` (VENUE_EDIT_OWN / VENUE_EDIT_ALL) inside the
    // standalone service function, which is mocked module-wide here — so nothing
    // in this file can prove a guest is refused. These cases only assert that a
    // FORBIDDEN coming back from the service becomes a 4xx instead of a 500.
    //
    // The real gate is covered without mocks in
    // `packages/service-core/test/services/venue/venue.media.test.ts`
    // ('should return FORBIDDEN when actor lacks VENUE_EDIT_OWN').

    describe('Service error mapping', () => {
        it('POST /media — answers 401 to a guest without reaching the service', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...USER_AGENT, 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: 'https://example.com/photo.jpg' })
            });
            expect(res.status).toBe(401);
            expect(mockAddVenueMedia).not.toHaveBeenCalled();
        });

        // NOTE: a guest on `GET .../media` is NOT asserted. The route is built with
        // `createCRUDRoute` and has no auth gate, so a guest reaches the service and gets its
        // FORBIDDEN as 403 where the error contract says 401 (reported, not encoded here).
        it('GET /media — maps a service FORBIDDEN to 403 for an authenticated actor', async () => {
            mockGetVenueMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'FORBIDDEN', message: 'Permission denied' }
            });

            const res = await app.request(BASE, { method: 'GET', headers: OWNER_HEADERS });
            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.error.code).toBe('FORBIDDEN');
        });

        it('DELETE /media/:mediaId — answers 401 to a guest without reaching the service', async () => {
            const res = await app.request(`${BASE}/${MEDIA_ID_1}`, {
                method: 'DELETE',
                headers: USER_AGENT
            });
            expect(res.status).toBe(401);
            expect(mockRemoveVenueMedia).not.toHaveBeenCalled();
        });
    });

    // ── Happy paths ───────────────────────────────────────────────────────

    describe('Happy path', () => {
        it('POST /media — adds a photo and returns it', async () => {
            mockAddVenueMedia.mockResolvedValue({
                data: { media: buildMediaRow(MEDIA_ID_1, 0) },
                error: undefined
            });

            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...OWNER_HEADERS, 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: 'https://example.com/photo.jpg' })
            });

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.id).toBe(MEDIA_ID_1);
        });

        it('GET /media — returns the gallery list', async () => {
            mockGetVenueMedia.mockResolvedValue({
                data: { media: [buildMediaRow(MEDIA_ID_1, 0), buildMediaRow(MEDIA_ID_2, 1)] },
                error: undefined
            });

            const res = await app.request(BASE, { method: 'GET', headers: OWNER_HEADERS });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(Array.isArray(body.data.media)).toBe(true);
        });

        it('PUT /media/:mediaId/featured — promotes a photo to featured', async () => {
            mockSetFeaturedVenueMedia.mockResolvedValue({
                data: { media: { ...buildMediaRow(MEDIA_ID_1, 0), isFeatured: true } },
                error: undefined
            });

            const res = await app.request(`${BASE}/${MEDIA_ID_1}/featured`, {
                method: 'PUT',
                headers: OWNER_HEADERS
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.media.isFeatured).toBe(true);
        });

        it('DELETE /media/:mediaId — removes a photo', async () => {
            mockRemoveVenueMedia.mockResolvedValue({
                data: { success: true },
                error: undefined
            });

            const res = await app.request(`${BASE}/${MEDIA_ID_1}`, {
                method: 'DELETE',
                headers: OWNER_HEADERS
            });

            expect(res.status).toBe(200);
        });
    });

    // ── Reorder route — must not be swallowed by :mediaId ────────────────────

    describe('Reorder route ordering', () => {
        it('PATCH /media/reorder is registered and calls the reorder service (not treated as a mediaId)', async () => {
            mockReorderVenueMedia.mockResolvedValue({
                data: { media: [buildMediaRow(MEDIA_ID_2, 0), buildMediaRow(MEDIA_ID_1, 1)] },
                error: undefined
            });

            const res = await app.request(`${BASE}/reorder`, {
                method: 'PATCH',
                headers: { ...OWNER_HEADERS, 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderedIds: [MEDIA_ID_2, MEDIA_ID_1] })
            });

            expect(res.status).toBe(200);
            expect(mockReorderVenueMedia).toHaveBeenCalledOnce();
            const call = mockReorderVenueMedia.mock.calls[0] as [
                unknown,
                unknown,
                { venueId: string; orderedIds: string[] }
            ];
            expect(call[2].venueId).toBe(VENUE_ID);
            expect(call[2].orderedIds).toEqual([MEDIA_ID_2, MEDIA_ID_1]);
        });

        it('GET on the reorder path is not treated as a successful list-by-mediaId match', async () => {
            // There is no GET /:id/media/:mediaId route, so this simply proves
            // "reorder" never accidentally satisfies a mediaId-shaped GET.
            const res = await app.request(`${BASE}/reorder`, {
                method: 'GET',
                headers: OWNER_HEADERS
            });
            expect(res.status).toBe(404);
        });
    });

    // ── Error handling ────────────────────────────────────────────────────

    describe('Error handling', () => {
        it('returns 404 NOT_FOUND when the service reports the listing missing', async () => {
            mockAddVenueMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'Venue listing not found' }
            });

            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...OWNER_HEADERS, 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: 'https://example.com/photo.jpg' })
            });

            expect(res.status).toBe(404);
        });

        it('reorder returns 400 when the service reports an orderedIds mismatch', async () => {
            mockReorderVenueMedia.mockResolvedValue({
                data: undefined,
                error: {
                    code: 'VALIDATION_ERROR',
                    message: 'orderedIds does not match visible media for this venue listing'
                }
            });

            const res = await app.request(`${BASE}/reorder`, {
                method: 'PATCH',
                headers: { ...OWNER_HEADERS, 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderedIds: [MEDIA_ID_1] })
            });

            expect(res.status).toBe(400);
        });
    });
});
