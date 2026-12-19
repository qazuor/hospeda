/**
 * Route tests for POST `/{admin,protected}/accommodations/:id/media`: add a photo to
 * an accommodation gallery (SPEC-204), table-driven over `[adminCtx, protectedCtx]`.
 *
 * HOS-2807 T-6.5 merged the twins `accommodation-add-media.test.ts` (admin) and
 * `accommodation-protected-add-media.test.ts` (protected) into this file. Every case
 * both had runs once per tier; the admin-only refusal of a USER stays admin-scoped.
 *
 * Coverage:
 * - Authentication: a guest gets 401 on both tiers; a USER without admin-panel access
 *   gets 403 on the admin tier
 * - Happy path: photo inserted, media row returned with the sortOrder the service set
 * - Error: accommodation not found returns 404; invalid body and non-UUID id return 400
 *
 * Testing strategy: mock `@repo/service-core` so no DB is needed. `@repo/db`
 * (`accommodationMediaModel.findByAccommodation`) is mocked so the plan cap check
 * does not need a real DB. The admin actor holds `ACCOMMODATION_UPDATE_ANY` and the
 * listing belongs to someone else, bypassing the per-plan cap (same semantics as the
 * upload route for admin actors). The protected actor is the HOST owner
 * (`ownerId === actor.id`), so the cap check always applies; the gallery holds two
 * photos and the new one is appended at sortOrder 2.
 *
 * @module test/routes/accommodation-add-media
 */

import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The owner-media guard (HOS-2597) compares the URL's cloud segment against the
// validated env value, which the shared test setup leaves unset. Pin it before
// imports load so `validateApiEnv()` (setup beforeAll) validates it into `env`.
vi.hoisted(() => {
    process.env.HOSPEDA_CLOUDINARY_CLOUD_NAME = 'hospeda';
});

// ---------------------------------------------------------------------------
// Hoist mocks: vi.hoisted() ensures variables are available before vi.mock()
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
    ACTOR_ID,
    actorHeaders,
    MEDIA_ID,
    UA_HEADERS
} from './accommodation/accommodation-route-fixtures';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const VALID_BODY = {
    url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    publicId: 'hospeda/dev/sample',
    caption: 'Vista al mar',
    alt: 'Foto del frente del alojamiento'
};

/**
 * The body the PROTECTED (owner) tier posts since HOS-2597: the guard only
 * accepts a URL our upload endpoint produced into this listing's Cloudinary
 * folder, so the fixture is an own-upload URL without a caller `publicId`
 * (the guard fills it from the URL and refuses a contradicting one).
 */
const PROTECTED_BODY = {
    url: `https://res.cloudinary.com/hospeda/image/upload/v1712345678/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123.jpg`,
    caption: 'Vista al mar',
    alt: 'Foto del frente del alojamiento'
};
const PROTECTED_PUBLIC_ID = `hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123`;

// ---------------------------------------------------------------------------
// Tier contexts
// ---------------------------------------------------------------------------

/** One tier the add-media endpoint lives under, with the state that tier implies. */
interface TierCtx {
    readonly tier: 'admin' | 'protected';
    /** Headers of the actor allowed to add a photo on this tier. */
    readonly authHeaders: Record<string, string>;
    /** The body this tier posts. Admin may register any URL; the owner tier is guarded by HOS-2597 and must carry an own-upload URL. */
    readonly body: Record<string, string>;
    /** Owner of the listing `getById` returns. */
    readonly ownerId: string;
    /** Photos already in the gallery, as the plan cap check counts them. */
    readonly existingCount: number;
    /** sortOrder the service assigns the new photo. */
    readonly sortOrder: number;
}

/** An admin-panel actor who may update any accommodation it does not own. */
const adminCtx: TierCtx = {
    tier: 'admin',
    authHeaders: actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'access.apiAdmin', 'accommodation.update.any'],
        json: true
    }),
    body: VALID_BODY,
    ownerId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    existingCount: 0,
    sortOrder: 0
};

/** The HOST owner of the stubbed accommodation. */
const protectedCtx: TierCtx = {
    tier: 'protected',
    authHeaders: actorHeaders({
        role: 'HOST',
        permissions: ['accommodation.update.own'],
        json: true
    }),
    body: PROTECTED_BODY,
    ownerId: ACTOR_ID,
    existingCount: 2,
    sortOrder: 2
};

const NOW = new Date('2026-01-15T12:00:00.000Z');

const buildCreatedMediaRow = ({
    sortOrder,
    body
}: {
    readonly sortOrder: number;
    readonly body: Record<string, string>;
}) => ({
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: body.url,
    publicId: body.publicId ?? PROTECTED_PUBLIC_ID,
    caption: body.caption,
    alt: body.alt,
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.PENDING,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('POST /{tier}/accommodations/:id/media — addMedia (SPEC-204)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    describe.each([adminCtx, protectedCtx])('$tier tier', (ctx) => {
        const BASE_URL = `/api/v1/${ctx.tier}/accommodations/${ACCOMMODATION_ID}/media`;
        const AUTH = ctx.authHeaders;

        beforeEach(() => {
            vi.clearAllMocks();

            mockGetById.mockResolvedValue({
                data: { id: ACCOMMODATION_ID, ownerId: ctx.ownerId },
                error: undefined
            });
            mockFindByAccommodation.mockResolvedValue({ items: [], total: ctx.existingCount });
            mockAddMedia.mockResolvedValue({
                data: {
                    media: buildCreatedMediaRow({ sortOrder: ctx.sortOrder, body: ctx.body })
                },
                error: undefined
            });
        });

        const post = (headers: Record<string, string>, url = BASE_URL) =>
            app.request(url, { method: 'POST', headers, body: JSON.stringify(ctx.body) });

        describe('Authentication', () => {
            it('should return 401 for a guest (no actor)', async () => {
                const res = await post({ ...UA_HEADERS, 'content-type': 'application/json' });

                expect(res.status).toBe(401);
                expect(mockAddMedia).not.toHaveBeenCalled();
            });
        });

        describe('Happy path', () => {
            it('should return 201 with the created media row', async () => {
                const res = await post(AUTH);

                expect(res.status).toBe(201);
                const body = await res.json();
                // Standard envelope: { success: true, data: { media: {...} }, metadata: {...} }
                expect(body.success).toBe(true);
                expect(body.data.media.id).toBe(MEDIA_ID);
                expect(body.data.media.accommodationId).toBe(ACCOMMODATION_ID);
                expect(body.data.media.url).toBe(ctx.body.url);
                expect(body.data.media.state).toBe('visible');
                expect(body.data.media.isFeatured).toBe(false);
                expect(body.data.media.sortOrder).toBe(ctx.sortOrder);
            });

            it('should call service.addMedia with accommodationId from URL param', async () => {
                const res = await post(AUTH);

                expect(res.status).toBe(201);
                expect(mockAddMedia).toHaveBeenCalledTimes(1);
                const firstCall = mockAddMedia.mock.calls[0] as [
                    unknown,
                    { accommodationId: string; media: { url: string } }
                ];
                expect(firstCall[1].accommodationId).toBe(ACCOMMODATION_ID);
                expect(firstCall[1].media.url).toBe(ctx.body.url);
            });
        });

        describe('Error handling', () => {
            it('should return 404 NOT_FOUND when the accommodation is not found', async () => {
                mockGetById.mockResolvedValue({
                    data: undefined,
                    error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
                });

                const res = await post(AUTH);

                expect(res.status).toBe(404);
                const body = await res.json();
                expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
                expect(mockAddMedia).not.toHaveBeenCalled();
            });

            it('should return 400 when the body is not a valid media payload', async () => {
                const res = await app.request(BASE_URL, {
                    method: 'POST',
                    headers: AUTH,
                    body: JSON.stringify({ url: 'not-a-url' })
                });

                expect(res.status).toBe(400);
                expect(mockAddMedia).not.toHaveBeenCalled();
            });

            it('should return 400 when the id is not a UUID', async () => {
                const res = await post(AUTH, `/api/v1/${ctx.tier}/accommodations/not-a-uuid/media`);

                expect(res.status).toBe(400);
                expect(mockAddMedia).not.toHaveBeenCalled();
            });
        });
    });

    describe('admin tier only', () => {
        beforeEach(() => {
            vi.clearAllMocks();
        });

        it('should return 403 for a USER without admin-panel access', async () => {
            const res = await app.request(
                `/api/v1/admin/accommodations/${ACCOMMODATION_ID}/media`,
                {
                    method: 'POST',
                    headers: actorHeaders({ role: 'USER', json: true }),
                    body: JSON.stringify(VALID_BODY)
                }
            );

            expect(res.status).toBe(403);
            expect(mockAddMedia).not.toHaveBeenCalled();
        });
    });
});
