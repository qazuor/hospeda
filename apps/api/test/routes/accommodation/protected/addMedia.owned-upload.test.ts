/**
 * Route tests for the owner-media guard (HOS-2597) on the accommodation
 * protected media writes: `POST /:id/media` and `POST /:id/media/featured`.
 *
 * Owner decision D17: the caller's `moderationState` is IGNORED and stripped —
 * only an image OUR upload endpoint produced (this listing's Cloudinary folder)
 * is accepted, any other URL is a 400 before the service is ever called.
 *
 * Cases (per endpoint):
 * - (a) own-upload URL + explicit `moderationState` (PENDING/REJECTED) → the
 *   service receives NO moderationState and a `publicId` filled from the URL;
 * - (b) foreign URL + `moderationState: 'APPROVED'` → 400 VALIDATION_ERROR,
 *   service NOT called (the regression case D17 pins down);
 * - (c) own-upload URL without `moderationState` → works as before, `publicId`
 *   filled from the URL.
 *
 * Testing strategy: `@repo/service-core` is mocked (no DB), the listing-access
 * ports come from the shared fixtures (the actor owns the listing), and the
 * cloud name is pinned through `process.env` BEFORE any import runs so
 * `validateApiEnv()` (shared setup) validates it into `env` — the same hoisted
 * pattern the rate-limit route tests use.
 *
 * @module test/routes/accommodation/protected/addMedia.owned-upload
 */
import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The guard compares the URL's cloud segment against the validated env value,
// which the shared test setup leaves unset. Pin it before imports load so
// `validateApiEnv()` (setup beforeAll) validates it into `env`.
vi.hoisted(() => {
    process.env.HOSPEDA_CLOUDINARY_CLOUD_NAME = 'hospeda';
});

const { mockAddMedia, mockAddFeaturedMedia, mockGetById } = vi.hoisted(() => ({
    mockAddMedia: vi.fn(),
    mockAddFeaturedMedia: vi.fn(),
    mockGetById: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                addMedia: mockAddMedia,
                addFeaturedMedia: mockAddFeaturedMedia,
                getById: mockGetById
            };
        })
    };
});

vi.mock('../../../../src/utils/listing-access/ports', async () =>
    (await import('../accommodation-route-fixtures')).listingAccessPortsFactory()
);

vi.mock('../../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACCOMMODATION_ID,
    ACTOR_ID,
    actorHeaders,
    MEDIA_ID
} from '../accommodation-route-fixtures';

const OWN_URL = `https://res.cloudinary.com/hospeda/image/upload/v1712345678/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123.jpg`;
const OWN_PUBLIC_ID = `hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123`;
const FOREIGN_URL = 'https://images.unsplash.com/photo-1234567890';
const OTHER_CLOUD_URL = `https://res.cloudinary.com/othercloud/image/upload/v1/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc.jpg`;

const HOST_HEADERS = actorHeaders({
    role: 'HOST',
    permissions: ['accommodation.update.own'],
    json: true
});

const NOW = new Date('2026-01-15T12:00:00.000Z');

const createdMediaRow = () => ({
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: OWN_URL,
    publicId: OWN_PUBLIC_ID,
    caption: undefined,
    alt: 'Vista de la pileta',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder: 2,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

describe('POST /protected/accommodations/:id/media — owner guard (HOS-2597)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();

        mockGetById.mockResolvedValue({
            data: { id: ACCOMMODATION_ID, ownerId: ACTOR_ID },
            error: undefined
        });
        mockAddMedia.mockResolvedValue({
            data: { media: createdMediaRow() },
            error: undefined
        });
        mockAddFeaturedMedia.mockResolvedValue({
            data: { media: { ...createdMediaRow(), isFeatured: true }, previousFeatured: null },
            error: undefined
        });
    });

    const post = (path: string, body: Record<string, unknown>) =>
        app.request(path, { method: 'POST', headers: HOST_HEADERS, body: JSON.stringify(body) });

    it('(c) accepts an own-upload URL without moderationState and fills publicId from the URL', async () => {
        const res = await post(`/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media`, {
            url: OWN_URL,
            alt: 'Vista de la pileta'
        });

        expect(res.status).toBe(201);
        expect(mockAddMedia).toHaveBeenCalledTimes(1);
        const serviceInput = (
            mockAddMedia.mock.calls[0] as [unknown, { media: Record<string, unknown> }]
        )[1];
        expect(serviceInput.media.publicId).toBe(OWN_PUBLIC_ID);
        expect(serviceInput.media).not.toHaveProperty('moderationState');
        expect(serviceInput.media.url).toBe(OWN_URL);
    });

    it.each([
        ModerationStatusEnum.PENDING,
        ModerationStatusEnum.REJECTED
    ] as const)('(a) strips a caller moderationState of %s — the service receives none', async (state) => {
        const res = await post(`/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media`, {
            url: OWN_URL,
            moderationState: state
        });

        expect(res.status).toBe(201);
        expect(mockAddMedia).toHaveBeenCalledTimes(1);
        const serviceInput = (
            mockAddMedia.mock.calls[0] as [unknown, { media: Record<string, unknown> }]
        )[1];
        expect(serviceInput.media).not.toHaveProperty('moderationState');
        expect(serviceInput.media.publicId).toBe(OWN_PUBLIC_ID);
    });

    it('(b) rejects a foreign URL that claims APPROVED with 400 and never calls the service', async () => {
        const res = await post(`/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media`, {
            url: FOREIGN_URL,
            moderationState: ModerationStatusEnum.APPROVED
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockAddMedia).not.toHaveBeenCalled();
    });

    it('(b) rejects a Cloudinary URL from another cloud the same way', async () => {
        const res = await post(`/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media`, {
            url: OTHER_CLOUD_URL,
            moderationState: ModerationStatusEnum.APPROVED
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockAddMedia).not.toHaveBeenCalled();
    });

    it('(b) still rejects a foreign URL without any moderationState', async () => {
        const res = await post(`/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media`, {
            url: FOREIGN_URL
        });

        expect(res.status).toBe(400);
        expect(mockAddMedia).not.toHaveBeenCalled();
    });
});

describe('POST /protected/accommodations/:id/media/featured — owner guard (HOS-2597)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    const post = (body: Record<string, unknown>) =>
        app.request(`/api/v1/protected/accommodations/${ACCOMMODATION_ID}/media/featured`, {
            method: 'POST',
            headers: HOST_HEADERS,
            body: JSON.stringify(body)
        });

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetById.mockResolvedValue({
            data: { id: ACCOMMODATION_ID, ownerId: ACTOR_ID },
            error: undefined
        });
        mockAddFeaturedMedia.mockResolvedValue({
            data: { media: { ...createdMediaRow(), isFeatured: true }, previousFeatured: null },
            error: undefined
        });
    });

    it('(c) accepts an own-upload URL without moderationState as the cover', async () => {
        const res = await post({ url: OWN_URL, alt: 'Frente del alojamiento' });

        expect(res.status).toBe(201);
        expect(mockAddFeaturedMedia).toHaveBeenCalledTimes(1);
        const serviceInput = (
            mockAddFeaturedMedia.mock.calls[0] as [unknown, { media: Record<string, unknown> }]
        )[1];
        expect(serviceInput.media.publicId).toBe(OWN_PUBLIC_ID);
        expect(serviceInput.media).not.toHaveProperty('moderationState');
    });

    it('(a) strips a caller moderationState of REJECTED from the cover payload', async () => {
        const res = await post({
            url: OWN_URL,
            moderationState: ModerationStatusEnum.REJECTED
        });

        expect(res.status).toBe(201);
        expect(mockAddFeaturedMedia).toHaveBeenCalledTimes(1);
        const serviceInput = (
            mockAddFeaturedMedia.mock.calls[0] as [unknown, { media: Record<string, unknown> }]
        )[1];
        expect(serviceInput.media).not.toHaveProperty('moderationState');
    });

    it('(b) rejects a foreign URL that claims APPROVED with 400 and never calls the service', async () => {
        const res = await post({
            url: FOREIGN_URL,
            moderationState: ModerationStatusEnum.APPROVED
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockAddFeaturedMedia).not.toHaveBeenCalled();
    });

    it('(b) rejects a Cloudinary URL from another cloud the same way', async () => {
        const res = await post({ url: OTHER_CLOUD_URL });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockAddFeaturedMedia).not.toHaveBeenCalled();
    });
});
