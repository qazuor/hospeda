/**
 * Route tests for the CREATE media guard (HOS-3160) on
 * `POST /api/v1/protected/accommodations`.
 *
 * Owner decision D17 (2026-12-19): a photo is born approved only if it went
 * through OUR upload endpoint, which lives in the per-listing Cloudinary
 * folder `buildEntityFolder(entityType, entityId)`. At CREATE there is no
 * listing id yet, so no URL can ever be inside the future listing's folder —
 * the create boundary therefore rejects every photo
 * (`HttpMediaCreateSchema`, message key
 * `zodError.accommodation.media.photosNotCreatable`) BEFORE the service is
 * ever reached. Before this guard, `AccommodationService._afterCreate` fanned
 * the photos out into `accommodation_media` with the caller's
 * `moderationState` (or the default APPROVED) at any URL — the same bypass
 * HOS-2597 closed on the owner media routes.
 *
 * Cases:
 * - `media.featuredImage` / `media.gallery` (any URL, any `moderationState`,
 *   including an own-looking Cloudinary URL) → 400 VALIDATION_ERROR with the
 *   new message key at the `media.<key>` path, and `create` is NOT called;
 * - a clean body, `media: null`, `media: {}` and a videos-only `media` still
 *   create normally (201) and reach the service without photos.
 *
 * Testing strategy: `@repo/service-core` is mocked (no DB), the listing-access
 * ports come from the shared fixtures (the actor is the would-be owner), and
 * the response payload is a minimal row that satisfies
 * `AccommodationProtectedSchema` so the response strip cannot mask the status.
 *
 * @module test/routes/accommodation/protected/create.media-guard
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The shared test setup validates the cloud name into `env` before the app
// boots; pin it before imports run, the same hoisted pattern the owner-media
// route tests use.
vi.hoisted(() => {
    process.env.HOSPEDA_CLOUDINARY_CLOUD_NAME = 'hospeda';
});

const { mockCreate } = vi.hoisted(() => ({
    mockCreate: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                create: mockCreate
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
import { ACCOMMODATION_ID, ACTOR_ID, actorHeaders } from '../accommodation-route-fixtures';

const FOREIGN_URL = 'https://images.unsplash.com/photo-1234567890';
const OWN_LOOKING_URL = `https://res.cloudinary.com/hospeda/image/upload/v1712345678/hospeda/test/accommodations/${ACCOMMODATION_ID}/gallery/abc123.jpg`;

const HOST_HEADERS = actorHeaders({
    role: 'HOST',
    permissions: ['accommodation.create'],
    json: true
});

const NOW = new Date('2026-01-15T12:00:00.000Z');

/** Minimal row that satisfies the route's `AccommodationProtectedSchema`. */
const createdAccommodation = () => ({
    id: ACCOMMODATION_ID,
    createdAt: NOW,
    updatedAt: NOW,
    createdById: null,
    updatedById: null,
    slug: 'test-hotel',
    name: 'Test Hotel',
    summary: 'A short but valid summary here',
    description: 'A detailed description for the test hotel that is long enough.',
    type: 'HOTEL',
    destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
    ownerId: ACTOR_ID,
    publicationStatus: 'DRAFT'
});

/** A create body that passes every other validation on the route. */
const cleanCreateBody = {
    name: 'Test Hotel',
    description: 'A detailed description for the test hotel that is long enough.',
    type: 'HOTEL',
    address: '123 Main St',
    latitude: -32,
    longitude: -58,
    maxGuests: 4,
    bedrooms: 2,
    bathrooms: 1,
    basePrice: 100,
    destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
    // The route handler always overrides this with actor.id, but the schema
    // requires it — echo the actor's own id, as real clients do.
    ownerId: ACTOR_ID
};

describe('POST /protected/accommodations — create media guard (HOS-3160)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockCreate.mockResolvedValue({
            data: createdAccommodation(),
            error: undefined
        });
    });

    const post = (body: Record<string, unknown>) =>
        app.request('/api/v1/protected/accommodations', {
            method: 'POST',
            headers: HOST_HEADERS,
            body: JSON.stringify(body)
        });

    it('rejects media.featuredImage (foreign URL, APPROVED) with 400 and never calls the service', async () => {
        const res = await post({
            ...cleanCreateBody,
            media: { featuredImage: { url: FOREIGN_URL, moderationState: 'APPROVED' } }
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(body.error.details).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    field: 'media.featuredImage',
                    messageKey: 'zodError.accommodation.media.photosNotCreatable'
                })
            ])
        );
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it('rejects media.gallery (foreign URL, APPROVED) with 400 and never calls the service', async () => {
        const res = await post({
            ...cleanCreateBody,
            media: { gallery: [{ url: FOREIGN_URL, moderationState: 'APPROVED' }] }
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(body.error.details).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    field: 'media.gallery',
                    messageKey: 'zodError.accommodation.media.photosNotCreatable'
                })
            ])
        );
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it('rejects an own-looking Cloudinary URL the same way (no listing id exists at create)', async () => {
        const res = await post({
            ...cleanCreateBody,
            media: { featuredImage: { url: OWN_LOOKING_URL, moderationState: 'APPROVED' } }
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it('rejects an empty gallery array like any other gallery value (this boundary writes no media)', async () => {
        const res = await post({ ...cleanCreateBody, media: { gallery: [] } });

        expect(res.status).toBe(400);
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it('creates normally without media and the domain input carries no media key', async () => {
        const res = await post(cleanCreateBody);

        expect(res.status).toBe(201);
        expect(mockCreate).toHaveBeenCalledTimes(1);
        const domainInput = (mockCreate.mock.calls[0] as [unknown, Record<string, unknown>])[1];
        expect(domainInput).not.toHaveProperty('media');
        expect(domainInput).not.toHaveProperty('videos');
        expect(domainInput.name).toBe(cleanCreateBody.name);
    });

    it('accepts media: null (still parsed as the nullable clear-signal) and creates without photos', async () => {
        const res = await post({ ...cleanCreateBody, media: null });

        expect(res.status).toBe(201);
        const domainInput = (mockCreate.mock.calls[0] as [unknown, Record<string, unknown>])[1];
        expect(domainInput.media).toBeNull();
        // HOS-372 behaviour kept: media: null is the explicit videos clear.
        expect(domainInput.videos).toBeNull();
    });

    it('accepts media: {} and creates without photos', async () => {
        const res = await post({ ...cleanCreateBody, media: {} });

        expect(res.status).toBe(201);
        const domainInput = (mockCreate.mock.calls[0] as [unknown, Record<string, unknown>])[1];
        expect(domainInput.media).toEqual({});
    });

    it('accepts a videos-only media object and keeps videos on their top-level column', async () => {
        const res = await post({
            ...cleanCreateBody,
            media: { videos: [{ url: 'https://youtu.be/abc' }] }
        });

        expect(res.status).toBe(201);
        const domainInput = (
            mockCreate.mock.calls[0] as [
                unknown,
                { videos?: Array<{ url: string }>; media?: Record<string, unknown> }
            ]
        )[1];
        expect(domainInput.videos).toHaveLength(1);
        expect(domainInput.videos?.[0]?.url).toBe('https://youtu.be/abc');
        const media = domainInput.media as Record<string, unknown> | undefined;
        expect(media).not.toHaveProperty('featuredImage');
        expect(media).not.toHaveProperty('gallery');
    });
    // HOS-3168: videos accept only YouTube, Vimeo and Dailymotion links.
    describe('video links (HOS-3168)', () => {
        it('rejects a foreign video URL with 400 and never calls the service', async () => {
            const res = await post({
                ...cleanCreateBody,
                media: { videos: [{ url: 'https://evil.example.com/clip.mp4' }] }
            });

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(body.error.details).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        field: 'media.videos.0.url',
                        messageKey: 'zodError.common.media.video.url.providerNotAllowed'
                    })
                ])
            );
            expect(mockCreate).not.toHaveBeenCalled();
        });

        it.each([
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'https://vimeo.com/123456789',
            'https://www.dailymotion.com/video/x7tgad0'
        ])('accepts %s', async (url) => {
            const res = await post({ ...cleanCreateBody, media: { videos: [{ url }] } });

            expect(res.status).toBe(201);
            expect(mockCreate).toHaveBeenCalledTimes(1);
        });

        it('ignores a caller moderationState: the service always receives APPROVED', async () => {
            const res = await post({
                ...cleanCreateBody,
                media: {
                    videos: [{ url: 'https://youtu.be/dQw4w9WgXcQ', moderationState: 'REJECTED' }]
                }
            });

            expect(res.status).toBe(201);
            const domainInput = (
                mockCreate.mock.calls[0] as [
                    unknown,
                    { videos?: Array<{ moderationState: string }> }
                ]
            )[1];
            expect(domainInput.videos?.[0]?.moderationState).toBe('APPROVED');
        });
    });
});
