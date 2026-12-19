/**
 * Regression test (HOS-3160) for `POST /api/v1/protected/accommodations/draft`:
 * a caller-sent `media` key must never create media rows.
 *
 * The draft flow is the web "publicar" entry point
 * (`AccommodationCreateDraftHttpSchema`, which declares NO `media` key) followed
 * by `httpToDomainAccommodationCreateDraft`, which carries no media either. Zod
 * strips the unknown key at the boundary, so a body that tries to bless an
 * arbitrary URL as an APPROVED photo reaches the service without it — pinned
 * here against the mocked service, which is where `AccommodationService.create`
 * would otherwise fan photos out into `accommodation_media` (via
 * `_afterCreate` → `syncAccommodationMedia`, the hole HOS-3160 closes on the
 * full create route).
 *
 * Testing strategy: `@repo/service-core` is mocked (no DB) and the
 * listing-access ports come from the shared fixtures, the same pattern the
 * owner-media route tests use.
 *
 * @module test/routes/accommodation/protected/createDraft.no-media
 */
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
    slug: 'test-draft',
    name: 'Draft Hotel',
    summary: 'A short but valid summary here',
    description: 'A detailed description for the test draft that is long enough.',
    type: 'HOUSE',
    destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
    ownerId: ACTOR_ID,
    publicationStatus: 'DRAFT'
});

describe('POST /protected/accommodations/draft — a caller media key never creates rows (HOS-3160)', () => {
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
        app.request('/api/v1/protected/accommodations/draft', {
            method: 'POST',
            headers: HOST_HEADERS,
            body: JSON.stringify(body)
        });

    it('strips a media blob that claims APPROVED on a foreign URL before the service', async () => {
        const res = await post({
            name: 'Draft Hotel',
            summary: 'A short but valid summary here',
            type: 'HOUSE',
            destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
            media: {
                featuredImage: { url: FOREIGN_URL, moderationState: 'APPROVED' },
                gallery: [{ url: FOREIGN_URL, moderationState: 'APPROVED' }]
            }
        });

        expect(res.status).toBe(201);
        expect(mockCreate).toHaveBeenCalledTimes(1);
        const domainInput = (mockCreate.mock.calls[0] as [unknown, Record<string, unknown>])[1];
        expect(domainInput).not.toHaveProperty('media');
        expect(domainInput).not.toHaveProperty('videos');
        expect(domainInput.ownerId).toBe(ACTOR_ID);
    });

    it('creates a normal draft when no media is sent (the web publicar flow)', async () => {
        const res = await post({
            name: 'Draft Hotel',
            summary: 'A short but valid summary here',
            type: 'HOUSE',
            destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
        });

        expect(res.status).toBe(201);
        expect(mockCreate).toHaveBeenCalledTimes(1);
        const domainInput = (mockCreate.mock.calls[0] as [unknown, Record<string, unknown>])[1];
        expect(domainInput).not.toHaveProperty('media');
    });
});
