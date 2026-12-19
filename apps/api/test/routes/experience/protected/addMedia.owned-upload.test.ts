/**
 * Route tests for the owner-media guard (HOS-2597) on the experience protected
 * media writes: `POST /:id/media` and `POST /:id/media/featured`.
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
 * - (c) own-upload URL without `moderationState` → works as before.
 *
 * Testing strategy: `@repo/service-core` standalone media helpers are mocked
 * (no DB) and the listing-access ports stub the owner facts and the effective
 * set, the same shape `venue/protected/addMedia.photo-limit.test.ts` uses. The
 * cloud name is pinned through `process.env` BEFORE any import runs so
 * `validateApiEnv()` (shared setup) validates it into `env` — the hoisted
 * pattern the rate-limit route tests use.
 *
 * @module test/routes/experience/protected/addMedia.owned-upload
 */
import { PublicationStatusEnum, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The guard compares the URL's cloud segment against the validated env value,
// which the shared test setup leaves unset. Pin it before imports load so
// `validateApiEnv()` (setup beforeAll) validates it into `env`.
vi.hoisted(() => {
    process.env.HOSPEDA_CLOUDINARY_CLOUD_NAME = 'hospeda';
});

const { mockAddExperienceMedia, mockAddExperienceFeaturedMedia } = vi.hoisted(() => ({
    mockAddExperienceMedia: vi.fn(),
    mockAddExperienceFeaturedMedia: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        addExperienceMedia: mockAddExperienceMedia,
        addExperienceFeaturedMedia: mockAddExperienceFeaturedMedia
    };
});

const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LISTING_ID = '00000000-0000-4000-8000-000000000001';

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: { ownerId: OWNER_ID, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: OWNER_ID
        }),
        billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: true,
                inheritsTouristVip: false,
                entries: [
                    { key: `edit_${vertical}_info`, value: 1, strategy: 'MAX' },
                    { key: `max_photos_per_${vertical}`, value: 15, strategy: 'SUM' }
                ]
            })
    })
}));

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const AUTH_HEADERS = {
    'Content-Type': 'application/json',
    'user-agent': 'vitest',
    'x-mock-actor-id': OWNER_ID,
    'x-mock-actor-role': 'HOST',
    'x-mock-actor-permissions': JSON.stringify(['experience.editOwn'])
};

const OWN_URL = `https://res.cloudinary.com/hospeda/image/upload/v1712345678/hospeda/test/experiences/${LISTING_ID}/gallery/abc123.jpg`;
const OWN_PUBLIC_ID = `hospeda/test/experiences/${LISTING_ID}/gallery/abc123`;
const FOREIGN_URL = 'https://images.unsplash.com/photo-1234567890';
const OTHER_CLOUD_URL = `https://res.cloudinary.com/othercloud/image/upload/v1/hospeda/test/experiences/${LISTING_ID}/gallery/abc.jpg`;

const NOW = new Date('2026-01-15T12:00:00.000Z');

/** A media row shaped for `ExperienceMediaSingleOutputSchema` (the response validator runs in tests). */
const createdMediaRow = () => ({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    experienceId: LISTING_ID,
    url: OWN_URL,
    publicId: OWN_PUBLIC_ID,
    caption: null,
    description: null,
    alt: 'Cena bajo las estrellas',
    attribution: null,
    moderationState: 'APPROVED' as const,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder: 0,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

/** The media payload the service receives, from the standalone helper's 3rd arg. */
const serviceMediaOf = (mock: ReturnType<typeof vi.fn>): Record<string, unknown> =>
    (mock.mock.calls[0] as [unknown, unknown, { media: Record<string, unknown> }])[2].media;

describe.each([
    {
        label: 'POST /protected/experiences/:id/media (gallery)',
        path: `/api/v1/protected/experiences/${LISTING_ID}/media`,
        featured: false,
        service: () => mockAddExperienceMedia
    },
    {
        label: 'POST /protected/experiences/:id/media/featured (cover)',
        path: `/api/v1/protected/experiences/${LISTING_ID}/media/featured`,
        featured: true,
        service: () => mockAddExperienceFeaturedMedia
    }
] as const)('$label — owner guard (HOS-2597)', (c) => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        c.service().mockResolvedValue({
            data: {
                media: { ...createdMediaRow(), ...(c.featured ? { isFeatured: true } : {}) },
                previousFeatured: null
            },
            error: undefined
        });
    });

    const post = (body: Record<string, unknown>) =>
        app.request(c.path, { method: 'POST', headers: AUTH_HEADERS, body: JSON.stringify(body) });

    it('(c) accepts an own-upload URL without moderationState and fills publicId from the URL', async () => {
        const res = await post({ url: OWN_URL, alt: 'Cena bajo las estrellas' });

        expect(res.status).toBe(201);
        expect(c.service()).toHaveBeenCalledTimes(1);
        const media = serviceMediaOf(c.service());
        expect(media.publicId).toBe(OWN_PUBLIC_ID);
        expect(media).not.toHaveProperty('moderationState');
        expect(media.url).toBe(OWN_URL);
    });

    it.each([
        'PENDING',
        'REJECTED'
    ] as const)('(a) strips a caller moderationState of %s — the service receives none', async (state) => {
        const res = await post({ url: OWN_URL, moderationState: state });

        expect(res.status).toBe(201);
        expect(c.service()).toHaveBeenCalledTimes(1);
        const media = serviceMediaOf(c.service());
        expect(media).not.toHaveProperty('moderationState');
        expect(media.publicId).toBe(OWN_PUBLIC_ID);
    });

    it('(b) rejects a foreign URL that claims APPROVED with 400 and never calls the service', async () => {
        const res = await post({
            url: FOREIGN_URL,
            moderationState: 'APPROVED'
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(c.service()).not.toHaveBeenCalled();
    });

    it('(b) rejects a Cloudinary URL from another cloud the same way', async () => {
        const res = await post({ url: OTHER_CLOUD_URL });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(c.service()).not.toHaveBeenCalled();
    });

    it('(b) still rejects a foreign URL without any moderationState', async () => {
        const res = await post({ url: FOREIGN_URL });

        expect(res.status).toBe(400);
        expect(c.service()).not.toHaveBeenCalled();
    });
});
