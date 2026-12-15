/**
 * Tests for the experience and venue media routes, admin and protected tiers
 * (HOS-372), table-driven over `{ experience, venue } x { admin, protected }`.
 *
 * HOS-2807 T-6.5 merged four twins into this file:
 * `experience/admin/media.test.ts`, `experience/protected/media.test.ts`,
 * `venue/admin/media.test.ts` and `venue/protected/media.test.ts`. The cases all
 * four shared run once per row; the cases only one tier (or one vertical) had
 * stay scoped to it, so every original assertion still runs.
 *
 * Covers, under `/api/v1/{admin,protected}/{experiences,venues}/:id/media`:
 * - POST   /media
 * - GET    /media
 * - PATCH  /media/reorder
 * - PUT    /media/:mediaId/featured
 * - DELETE /media/:mediaId
 *
 * Testing strategy: mock the standalone `@repo/service-core` media helpers so no
 * real DB is needed, then exercise the routes via `initApp()` with the
 * `x-mock-actor-*` header triplet (see `venue/admin/admin-venue.test.ts`).
 *
 * @module test/routes/experience-venue-media
 */

import {
    LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL,
    ModerationStatusEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { assertSupportEditContentOnly } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import type { Mock } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks: one helper set per vertical, plus the listing-access port state
// each tier needs (who owns the listing, whether the photo limit is granted).
// ---------------------------------------------------------------------------
const { mocks, portState } = vi.hoisted(() => {
    const helperSet = () => ({
        add: vi.fn(),
        remove: vi.fn(),
        get: vi.fn(),
        reorder: vi.fn(),
        setFeatured: vi.fn()
    });
    return {
        mocks: { experience: helperSet(), venue: helperSet() },
        portState: { ownerId: '', withPhotoLimit: false }
    };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        addExperienceMedia: mocks.experience.add,
        removeExperienceMedia: mocks.experience.remove,
        getExperienceMedia: mocks.experience.get,
        reorderExperienceMedia: mocks.experience.reorder,
        setFeaturedExperienceMedia: mocks.experience.setFeatured,
        addVenueMedia: mocks.venue.add,
        removeVenueMedia: mocks.venue.remove,
        getVenueMedia: mocks.venue.get,
        reorderVenueMedia: mocks.venue.reorder,
        setFeaturedVenueMedia: mocks.venue.setFeatured
    };
});

// The routes run the listing-access chain (HOS-2785). The ports are replaced: the
// listing is published, and the owner holds the edit entitlement of the vertical asked
// for. The protected tier's owner is the mock actor and also holds the photo limit; the
// admin tier's owner is someone else, so the admin actor is a foreign administrator.
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: portState.ownerId,
                publicationStatus: PublicationStatusEnum.PUBLISHED
            },
            ownerId: portState.ownerId
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({
            userId,
            vertical
        }: {
            userId: string;
            vertical: VerticalEnum.EXPERIENCE | VerticalEnum.VENUE;
        }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    {
                        key:
                            vertical === VerticalEnum.VENUE
                                ? 'edit_venue_info'
                                : 'edit_experience_info',
                        value: 1,
                        strategy: 'MAX'
                    },
                    ...(portState.withPhotoLimit
                        ? [
                              {
                                  key: LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL[vertical],
                                  value: 10,
                                  strategy: 'MAX' as const
                              }
                          ]
                        : [])
                ]
            })
    })
}));

// ---------------------------------------------------------------------------
// Import app AFTER mocks
// ---------------------------------------------------------------------------
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** The five helpers one vertical's media routes forward to. */
interface MediaHelperMocks {
    readonly add: Mock;
    readonly remove: Mock;
    readonly get: Mock;
    readonly reorder: Mock;
    readonly setFeatured: Mock;
}

/** One vertical with media routes on both tiers. */
interface VerticalRow {
    readonly vertical: 'experience' | 'venue';
    /** URL segment, e.g. `experiences`. */
    readonly segment: string;
    /** Parent-id key the helpers receive and the media row carries. */
    readonly idKey: 'experienceId' | 'venueId';
    readonly helpers: MediaHelperMocks;
    /** The `*.editAll` permission of the vertical. */
    readonly editAll: string;
    /** The `*.editOwn` permission of the vertical. */
    readonly editOwn: string;
    /** The owner role of the vertical. */
    readonly ownerRole: string;
}

/** One tier the media routes live under. */
interface TierRow {
    readonly tier: 'admin' | 'protected';
    /** Owner of the listing as the listing-access ports report it. */
    readonly ownerId: string;
    /** Whether the owner's effective set grants the photo limit. */
    readonly withPhotoLimit: boolean;
    /** Headers of the actor the happy paths run as. */
    readonly actorHeaders: (row: VerticalRow) => Record<string, string>;
}

const VERTICALS: readonly VerticalRow[] = [
    {
        vertical: 'experience',
        segment: 'experiences',
        idKey: 'experienceId',
        helpers: mocks.experience,
        editAll: 'experience.editAll',
        editOwn: 'experience.editOwn',
        ownerRole: 'EXPERIENCE_OWNER'
    },
    {
        vertical: 'venue',
        segment: 'venues',
        idKey: 'venueId',
        helpers: mocks.venue,
        editAll: 'venue.editAll',
        editOwn: 'venue.editOwn',
        ownerRole: 'VENUE_OWNER'
    }
];

const USER_AGENT = { 'user-agent': 'vitest' };
const ADMIN_ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const FOREIGN_OWNER_ID = '22222222-2222-4222-8222-222222222222';
const OWNER_ACTOR_ID = '33333333-3333-4333-8333-333333333333';

const adminHeaders = (row: VerticalRow): Record<string, string> => ({
    ...USER_AGENT,
    'x-mock-actor-id': ADMIN_ACTOR_ID,
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify([
        'access.panelAdmin',
        row.editAll,
        'listing.foreignContent.edit'
    ])
});

const ownerHeaders = (row: VerticalRow): Record<string, string> => ({
    ...USER_AGENT,
    'x-mock-actor-id': OWNER_ACTOR_ID,
    'x-mock-actor-role': row.ownerRole,
    'x-mock-actor-permissions': JSON.stringify([row.editOwn])
});

const TIERS: readonly TierRow[] = [
    {
        tier: 'admin',
        ownerId: FOREIGN_OWNER_ID,
        withPhotoLimit: false,
        actorHeaders: adminHeaders
    },
    {
        tier: 'protected',
        ownerId: OWNER_ACTOR_ID,
        withPhotoLimit: true,
        actorHeaders: ownerHeaders
    }
];

const MATRIX = TIERS.flatMap((tier) =>
    VERTICALS.map((vertical) => ({
        ...vertical,
        ...tier,
        label: `${tier.tier} ${vertical.vertical}`
    }))
);

const LISTING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEDIA_ID_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
const MEDIA_ID_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const JSON_CT = { 'Content-Type': 'application/json' };
const PHOTO = JSON.stringify({ url: 'https://example.com/photo.jpg' });

const buildMediaRow = ({
    idKey,
    id,
    sortOrder
}: {
    readonly idKey: VerticalRow['idKey'];
    readonly id: string;
    readonly sortOrder: number;
}) => ({
    id,
    [idKey]: LISTING_ID,
    url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`,
    publicId: `hospeda/dev/${id}`,
    caption: 'Vista panoramica',
    alt: 'Foto',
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

const baseUrl = ({ tier, segment }: { readonly tier: string; readonly segment: string }) =>
    `/api/v1/${tier}/${segment}/${LISTING_ID}/media`;

describe('Experience and venue media routes (HOS-372)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    // ── Cases every tier and vertical shares ─────────────────────────────────

    describe.each(MATRIX)('$label', (row) => {
        const { helpers, idKey } = row;
        const BASE = baseUrl(row);
        const HEADERS = row.actorHeaders(row);

        beforeEach(() => {
            vi.clearAllMocks();
            portState.ownerId = row.ownerId;
            portState.withPhotoLimit = row.withPhotoLimit;
        });

        describe('Happy path', () => {
            it('POST /media adds a photo and returns it', async () => {
                helpers.add.mockResolvedValue({
                    data: { media: buildMediaRow({ idKey, id: MEDIA_ID_1, sortOrder: 0 }) },
                    error: undefined
                });

                const res = await app.request(BASE, {
                    method: 'POST',
                    headers: { ...HEADERS, ...JSON_CT },
                    body: PHOTO
                });

                expect(res.status).toBe(201);
                const body = await res.json();
                expect(body.success).toBe(true);
                expect(body.data.media.id).toBe(MEDIA_ID_1);
            });

            it('GET /media returns the gallery list', async () => {
                helpers.get.mockResolvedValue({
                    data: {
                        media: [
                            buildMediaRow({ idKey, id: MEDIA_ID_1, sortOrder: 0 }),
                            buildMediaRow({ idKey, id: MEDIA_ID_2, sortOrder: 1 })
                        ]
                    },
                    error: undefined
                });

                const res = await app.request(BASE, { method: 'GET', headers: HEADERS });

                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.success).toBe(true);
                expect(Array.isArray(body.data.media)).toBe(true);
            });

            it('PUT /media/:mediaId/featured promotes a photo to featured', async () => {
                helpers.setFeatured.mockResolvedValue({
                    data: {
                        media: {
                            ...buildMediaRow({ idKey, id: MEDIA_ID_1, sortOrder: 0 }),
                            isFeatured: true
                        }
                    },
                    error: undefined
                });

                const res = await app.request(`${BASE}/${MEDIA_ID_1}/featured`, {
                    method: 'PUT',
                    headers: HEADERS
                });

                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.success).toBe(true);
                expect(body.data.media.isFeatured).toBe(true);
            });

            it('DELETE /media/:mediaId removes a photo', async () => {
                helpers.remove.mockResolvedValue({ data: { success: true }, error: undefined });

                const res = await app.request(`${BASE}/${MEDIA_ID_1}`, {
                    method: 'DELETE',
                    headers: HEADERS
                });

                expect(res.status).toBe(200);
            });
        });

        describe('Reorder route ordering', () => {
            it('PATCH /media/reorder is registered and calls the reorder service (not treated as a mediaId)', async () => {
                helpers.reorder.mockResolvedValue({
                    data: {
                        media: [
                            buildMediaRow({ idKey, id: MEDIA_ID_2, sortOrder: 0 }),
                            buildMediaRow({ idKey, id: MEDIA_ID_1, sortOrder: 1 })
                        ]
                    },
                    error: undefined
                });

                const res = await app.request(`${BASE}/reorder`, {
                    method: 'PATCH',
                    headers: { ...HEADERS, ...JSON_CT },
                    body: JSON.stringify({ orderedIds: [MEDIA_ID_2, MEDIA_ID_1] })
                });

                expect(res.status).toBe(200);
                expect(helpers.reorder).toHaveBeenCalledOnce();
                const call = helpers.reorder.mock.calls[0] as [
                    unknown,
                    unknown,
                    Record<string, unknown>
                ];
                expect(call[2][idKey]).toBe(LISTING_ID);
                expect(call[2].orderedIds).toEqual([MEDIA_ID_2, MEDIA_ID_1]);
            });

            it('GET on the reorder path is not treated as a successful list-by-mediaId match', async () => {
                // There is no GET /:id/media/:mediaId route, so this simply proves
                // "reorder" never accidentally satisfies a mediaId-shaped GET.
                const res = await app.request(`${BASE}/reorder`, {
                    method: 'GET',
                    headers: HEADERS
                });
                expect(res.status).toBe(404);
            });
        });

        describe('Error handling', () => {
            it('returns 404 NOT_FOUND when the service reports the listing missing', async () => {
                helpers.add.mockResolvedValue({
                    data: undefined,
                    error: { code: 'NOT_FOUND', message: 'Listing not found' }
                });

                const res = await app.request(BASE, {
                    method: 'POST',
                    headers: { ...HEADERS, ...JSON_CT },
                    body: PHOTO
                });

                expect(res.status).toBe(404);
            });

            it('reorder returns 400 when the service reports an orderedIds mismatch', async () => {
                helpers.reorder.mockResolvedValue({
                    data: undefined,
                    error: {
                        code: 'VALIDATION_ERROR',
                        message: 'orderedIds does not match visible media for this listing'
                    }
                });

                const res = await app.request(`${BASE}/reorder`, {
                    method: 'PATCH',
                    headers: { ...HEADERS, ...JSON_CT },
                    body: JSON.stringify({ orderedIds: [MEDIA_ID_1] })
                });

                expect(res.status).toBe(400);
            });
        });
    });

    // ── Admin tier only ───────────────────────────────────────────────────────

    describe.each(VERTICALS)('admin $vertical: authorization', (row) => {
        const BASE = baseUrl({ tier: 'admin', segment: row.segment });

        beforeEach(() => {
            vi.clearAllMocks();
            portState.ownerId = FOREIGN_OWNER_ID;
            portState.withPhotoLimit = false;
        });

        it('POST /media returns 403 when actor lacks LISTING_FOREIGN_CONTENT_EDIT', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: {
                    ...USER_AGENT,
                    'x-mock-actor-id': ADMIN_ACTOR_ID,
                    'x-mock-actor-role': 'ADMIN',
                    'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin']),
                    ...JSON_CT
                },
                body: PHOTO
            });
            expect(res.status).toBe(403);
        });
    });

    // HOS-2785: an admin who does NOT own the venue. The actor (1111...) is not the venue
    // owner (2222...), so the listing-access chain runs step 3 (action 15) and opens the
    // administrative scope around the content call. The service helper is replaced by one
    // that applies the REAL `assertSupportEditContentOnly` gate, which is what the service
    // runs inside that scope: content only, and never a moderation verdict.
    describe('admin venue: admin who is not the venue owner (HOS-2785)', () => {
        const BASE = baseUrl({ tier: 'admin', segment: 'venues' });
        const venue = VERTICALS[1] as VerticalRow;

        beforeEach(() => {
            vi.clearAllMocks();
            portState.ownerId = FOREIGN_OWNER_ID;
            portState.withPhotoLimit = false;
            mocks.venue.add.mockImplementation(
                async (
                    _model: unknown,
                    _actor: unknown,
                    input: { media: Record<string, unknown> }
                ) => {
                    assertSupportEditContentOnly({ data: { media: input.media } });
                    return {
                        data: {
                            media: buildMediaRow({ idKey: 'venueId', id: MEDIA_ID_1, sortOrder: 0 })
                        },
                        error: undefined
                    };
                }
            );
        });

        it('POST /media accepts a photo without a moderation verdict', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...adminHeaders(venue), ...JSON_CT },
                body: JSON.stringify({
                    url: 'https://example.com/photo.jpg',
                    publicId: 'hospeda/dev/photo'
                })
            });

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(mocks.venue.add).toHaveBeenCalledTimes(1);
        });

        it('POST /media answers 403 FORBIDDEN when the body carries an APPROVED verdict', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...adminHeaders(venue), ...JSON_CT },
                body: JSON.stringify({
                    url: 'https://example.com/photo.jpg',
                    publicId: 'hospeda/dev/photo',
                    moderationState: ModerationStatusEnum.APPROVED
                })
            });

            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('FORBIDDEN');
        });
    });

    // ── Protected tier only ───────────────────────────────────────────────────
    //
    // NOT an authorization test for the owner. Authorization lives in
    // `check{Experience,Venue}CanEditMedia` (`*_EDIT_OWN` / `*_EDIT_ALL`) inside the
    // standalone service function, which is mocked module-wide here, so nothing in this
    // file can prove an authenticated non-owner is refused. These cases assert that a guest
    // is stopped before the service, and that a FORBIDDEN coming back from the service
    // becomes a 4xx instead of a 500. The real gate is covered without mocks in
    // `packages/service-core/test/services/{experience,venue}/{experience,venue}.media.test.ts`.

    describe.each(VERTICALS)('protected $vertical: guest and service error mapping', (row) => {
        const BASE = baseUrl({ tier: 'protected', segment: row.segment });

        beforeEach(() => {
            vi.clearAllMocks();
            portState.ownerId = OWNER_ACTOR_ID;
            portState.withPhotoLimit = true;
        });

        it('POST /media answers 401 to a guest without reaching the service', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...USER_AGENT, ...JSON_CT },
                body: PHOTO
            });
            expect(res.status).toBe(401);
            expect(row.helpers.add).not.toHaveBeenCalled();
        });

        it('GET /media answers 401 to a guest without reaching the service (HOS-2969)', async () => {
            const res = await app.request(BASE, { method: 'GET', headers: USER_AGENT });
            expect(res.status).toBe(401);
            expect(row.helpers.get).not.toHaveBeenCalled();
        });

        it('GET /media maps a service FORBIDDEN to 403 for an authenticated actor', async () => {
            row.helpers.get.mockResolvedValue({
                data: undefined,
                error: { code: 'FORBIDDEN', message: 'Permission denied' }
            });

            const res = await app.request(BASE, { method: 'GET', headers: ownerHeaders(row) });
            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.error.code).toBe('FORBIDDEN');
        });

        it('DELETE /media/:mediaId answers 401 to a guest without reaching the service', async () => {
            const res = await app.request(`${BASE}/${MEDIA_ID_1}`, {
                method: 'DELETE',
                headers: USER_AGENT
            });
            expect(res.status).toBe(401);
            expect(row.helpers.remove).not.toHaveBeenCalled();
        });
    });
});
