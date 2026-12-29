/**
 * Route tests for the accommodation gallery write endpoints that the admin and
 * the protected (owner-facing) tiers expose identically (SPEC-204 T-018..T-020),
 * table-driven over `[adminCtx, protectedCtx]`:
 *
 * - GET    `/{tier}/accommodations/:id/media` (admin: adminGetMedia; protected:
 *   getAccommodationMediaForReader)
 * - DELETE `/{tier}/accommodations/:id/media/:mediaId` (removeMedia)
 * - PATCH  `/{tier}/accommodations/:id/media/reorder` (reorderMedia)
 * - PUT    `/{tier}/accommodations/:id/media/:mediaId/featured` (setFeaturedMedia)
 *
 * HOS-2807 T-6.5 merged eight twins into this file: `accommodation-get-media`,
 * `accommodation-remove-media`, `accommodation-reorder-media` and
 * `accommodation-set-featured-media`, and their `accommodation-protected-*`
 * counterparts. Each pair differed only in the tier prefix and the actor (and, for
 * the list read, in the service seam the tier reads through); every case runs once
 * per tier.
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed. The listing and
 * the plan come from the listing-access ports, never the database.
 *
 * @module test/routes/accommodation-media-tiers
 */

import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import type { Mock } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks
// ---------------------------------------------------------------------------
const {
    mockAdminGetMedia,
    mockGetAccommodationMediaForReader,
    mockRemoveMedia,
    mockReorderMedia,
    mockSetFeaturedMedia
} = vi.hoisted(() => ({
    mockAdminGetMedia: vi.fn(),
    mockGetAccommodationMediaForReader: vi.fn(),
    mockRemoveMedia: vi.fn(),
    mockReorderMedia: vi.fn(),
    mockSetFeaturedMedia: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        getAccommodationMediaForReader: mockGetAccommodationMediaForReader,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                adminGetMedia: mockAdminGetMedia,
                removeMedia: mockRemoveMedia,
                reorderMedia: mockReorderMedia,
                setFeaturedMedia: mockSetFeaturedMedia
            };
        })
    };
});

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

// ---------------------------------------------------------------------------
// Tier contexts
// ---------------------------------------------------------------------------

/**
 * The seam one tier's gallery list read goes through. The admin tier calls
 * `AccommodationService.adminGetMedia` (a `Result`); the protected tier calls the
 * standalone `getAccommodationMediaForReader` (a plain list, or a thrown `ServiceError`).
 */
interface GetMediaSeam {
    readonly mock: Mock;
    readonly arrangeList: (media: readonly unknown[]) => void;
    readonly arrangeNotFound: () => Promise<void>;
    /** Asserts the seam received the accommodation id from the URL. */
    readonly expectCalledFor: (accommodationId: string) => void;
}

/** One tier the gallery endpoints live under. */
interface TierCtx {
    readonly tier: 'admin' | 'protected';
    /** Headers of the actor allowed to write the gallery on this tier. */
    readonly authHeaders: Record<string, string>;
    readonly getMedia: GetMediaSeam;
}

/** An admin-panel actor who may update any accommodation. */
const adminCtx: TierCtx = {
    tier: 'admin',
    authHeaders: actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'access.apiAdmin', 'accommodation.update.any'],
        json: true
    }),
    getMedia: {
        mock: mockAdminGetMedia,
        arrangeList: (media) =>
            mockAdminGetMedia.mockResolvedValue({ data: { media }, error: undefined }),
        arrangeNotFound: async () => {
            mockAdminGetMedia.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
            });
        },
        expectCalledFor: (accommodationId) => {
            expect(mockAdminGetMedia).toHaveBeenCalledTimes(1);
            const firstCall = mockAdminGetMedia.mock.calls[0] as [
                unknown,
                { accommodationId: string; state?: string }
            ];
            expect(firstCall[1].accommodationId).toBe(accommodationId);
        }
    }
};

/** The HOST owner of the stubbed accommodation. */
const protectedCtx: TierCtx = {
    tier: 'protected',
    authHeaders: actorHeaders({
        role: 'HOST',
        permissions: ['accommodation.update.own'],
        json: true
    }),
    getMedia: {
        mock: mockGetAccommodationMediaForReader,
        arrangeList: (media) => mockGetAccommodationMediaForReader.mockResolvedValue(media),
        arrangeNotFound: async () => {
            const { ServiceError } = await import('@repo/service-core');
            mockGetAccommodationMediaForReader.mockRejectedValue(
                new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found')
            );
        },
        expectCalledFor: (accommodationId) => {
            expect(mockGetAccommodationMediaForReader).toHaveBeenCalledWith(
                expect.objectContaining({ accommodationId })
            );
        }
    }
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const ACCOMMODATION_ID = '00000000-0000-4000-8000-000000000001';
const MEDIA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MEDIA_ID_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
const MEDIA_ID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';
const NOW = new Date('2026-01-15T12:00:00.000Z');

const buildMediaRow = ({
    id,
    sortOrder,
    isFeatured = false
}: {
    readonly id: string;
    readonly sortOrder: number;
    readonly isFeatured?: boolean;
}) => ({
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
    isFeatured,
    sortOrder,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

// After reorder: MEDIA_ID_2 is first, MEDIA_ID_1 is second.
const MEDIA_LIST = [
    buildMediaRow({ id: MEDIA_ID_1, sortOrder: 0 }),
    buildMediaRow({ id: MEDIA_ID_2, sortOrder: 1 })
];
const REORDERED_LIST = [
    buildMediaRow({ id: MEDIA_ID_2, sortOrder: 0 }),
    buildMediaRow({ id: MEDIA_ID_1, sortOrder: 1 })
];
const VALID_REORDER_BODY = { orderedIds: [MEDIA_ID_2, MEDIA_ID_1] };

const mediaBase = ({ tier }: { readonly tier: TierCtx['tier'] }) =>
    `/api/v1/${tier}/accommodations/${ACCOMMODATION_ID}/media`;

describe('Accommodation gallery writes, admin and protected tiers (SPEC-204)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockRemoveMedia.mockResolvedValue({ data: { success: true }, error: undefined });
        mockReorderMedia.mockResolvedValue({ data: { media: REORDERED_LIST }, error: undefined });
        mockSetFeaturedMedia.mockResolvedValue({
            data: { media: buildMediaRow({ id: MEDIA_ID, sortOrder: 0, isFeatured: true }) },
            error: undefined
        });
    });

    describe.each([adminCtx, protectedCtx])('$tier tier', (ctx) => {
        const BASE = mediaBase(ctx);
        const AUTH = ctx.authHeaders;

        describe('GET /:id/media (list)', () => {
            const seam = ctx.getMedia;
            const get = (headers: Record<string, string> = AUTH) =>
                app.request(BASE, { method: 'GET', headers });

            beforeEach(() => {
                seam.arrangeList(MEDIA_LIST);
            });

            it('should return 401 for a guest (no actor)', async () => {
                const res = await get(UA_HEADERS);

                expect(res.status).toBe(401);
                expect(seam.mock).not.toHaveBeenCalled();
            });

            it('should return 200 with the media list', async () => {
                const res = await get();

                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.success).toBe(true);
                expect(body.data.media).toHaveLength(2);
                expect(body.data.media[0].id).toBe(MEDIA_ID_1);
                expect(body.data.media[0].sortOrder).toBe(0);
                expect(body.data.media[1].id).toBe(MEDIA_ID_2);
                expect(body.data.media[1].sortOrder).toBe(1);
            });

            it('should call the list seam with accommodationId from URL param', async () => {
                const res = await get();

                expect(res.status).toBe(200);
                seam.expectCalledFor(ACCOMMODATION_ID);
            });

            it('should return empty media array when accommodation has no photos', async () => {
                seam.arrangeList([]);

                const res = await get();

                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.data.media).toHaveLength(0);
            });

            it('should return 404 NOT_FOUND when accommodation is not found', async () => {
                await seam.arrangeNotFound();

                const res = await get();

                expect(res.status).toBe(404);
                const body = await res.json();
                expect(body.error.code).toBe('NOT_FOUND');
            });
        });

        describe('DELETE /:id/media/:mediaId (removeMedia)', () => {
            const URL = `${BASE}/${MEDIA_ID}`;
            const send = (headers: Record<string, string> = AUTH, url = URL) =>
                app.request(url, { method: 'DELETE', headers });

            it('should return 401 for a guest (no actor)', async () => {
                const res = await send(UA_HEADERS);

                expect(res.status).toBe(401);
                expect(mockRemoveMedia).not.toHaveBeenCalled();
            });

            it('should return 200 with the service result', async () => {
                const res = await send();

                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.success).toBe(true);
                expect(body.data.success).toBe(true);
            });

            it('should call service.removeMedia with correct params from URL', async () => {
                const res = await send();

                expect(res.status).toBe(200);
                expect(mockRemoveMedia).toHaveBeenCalledTimes(1);
                const firstCall = mockRemoveMedia.mock.calls[0] as [
                    unknown,
                    Record<string, unknown>
                ];
                expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
                expect(firstCall[1].mediaId).toBe(MEDIA_ID);
            });

            it('should return 404 NOT_FOUND when the media row is not found', async () => {
                mockRemoveMedia.mockResolvedValue({
                    data: undefined,
                    error: { code: 'NOT_FOUND', message: 'service refusal' }
                });

                const res = await send();

                expect(res.status).toBe(404);
                const body = await res.json();
                expect(body.error.code).toBe('NOT_FOUND');
            });

            it('should not read "reorder" as a mediaId (400, never reaches the service)', async () => {
                // PATCH /:id/media/reorder owns that path; a DELETE there is a mediaId that is
                // not a UUID.
                const res = await send(AUTH, `${BASE}/reorder`);

                expect(res.status).toBe(400);
                expect(mockRemoveMedia).not.toHaveBeenCalled();
            });
        });

        describe('PATCH /:id/media/reorder (reorderMedia)', () => {
            const URL = `${BASE}/reorder`;
            const send = (headers: Record<string, string> = AUTH) =>
                app.request(URL, {
                    method: 'PATCH',
                    headers,
                    body: JSON.stringify(VALID_REORDER_BODY)
                });

            it('should return 401 for a guest (no actor)', async () => {
                const res = await send({ ...UA_HEADERS, 'content-type': 'application/json' });

                expect(res.status).toBe(401);
                expect(mockReorderMedia).not.toHaveBeenCalled();
            });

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
                const firstCall = mockReorderMedia.mock.calls[0] as [
                    unknown,
                    Record<string, unknown>
                ];
                expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
                expect(firstCall[1].orderedIds).toEqual([MEDIA_ID_2, MEDIA_ID_1]);
            });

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
                const res = await app.request(URL, {
                    method: 'PATCH',
                    headers: AUTH,
                    body: JSON.stringify({ orderedIds: [] })
                });

                expect(res.status).toBe(400);
                expect(mockReorderMedia).not.toHaveBeenCalled();
            });

            it('should return 400 when orderedIds is missing from the body', async () => {
                const res = await app.request(URL, {
                    method: 'PATCH',
                    headers: AUTH,
                    body: JSON.stringify({})
                });

                expect(res.status).toBe(400);
                expect(mockReorderMedia).not.toHaveBeenCalled();
            });
        });

        describe('PUT /:id/media/:mediaId/featured (setFeaturedMedia)', () => {
            const URL = `${BASE}/${MEDIA_ID}/featured`;
            const send = (headers: Record<string, string> = AUTH) =>
                app.request(URL, { method: 'PUT', headers });

            it('should return 401 for a guest (no actor)', async () => {
                const res = await send(UA_HEADERS);

                expect(res.status).toBe(401);
                expect(mockSetFeaturedMedia).not.toHaveBeenCalled();
            });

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

            it('should return 422 with its reason when the photo is of a unit group (HOS-4469)', async () => {
                mockSetFeaturedMedia.mockResolvedValue({
                    data: undefined,
                    error: {
                        code: 'UNIT_PHOTO_CANNOT_BE_COVER',
                        message: 'service refusal',
                        reason: 'UNIT_PHOTO_CANNOT_BE_COVER'
                    }
                });

                const res = await send();

                expect(res.status).toBe(422);
                const body = await res.json();
                expect(body.error).toMatchObject({
                    code: 'UNIT_PHOTO_CANNOT_BE_COVER',
                    reason: 'UNIT_PHOTO_CANNOT_BE_COVER'
                });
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
});
