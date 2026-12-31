/**
 * The owner's routes for the photos of a unit group (HOS-4471): the cap that step 7 judges and its
 * details (AC-3.2), the pre-trial draft and the trial (AC-15.7, AC-15.8), whose cap it is, and what
 * reaches the service. The cap under the lock and the order are in
 * `packages/service-core/test/integration/services/unit-group-media-race.integration.test.ts`.
 */
import { accommodationMediaModel } from '@repo/db';
import { PermissionEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { AccommodationService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const SUPPORT = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const PHOTO = '55555555-5555-4555-8555-555555555555';
const FOLDER = `hospeda/test/accommodations/${LISTING}`;
const IMAGE = `https://res.cloudinary.com/hospeda/image/upload/v1/${FOLDER}/gallery/abc.jpg`;

const state = vi.hoisted(() => {
    // Before any import: the shared setup validates the environment once.
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
    return {
        owner: '' as string | null,
        status: 'DRAFT',
        entries: [] as { key: string; value: number; strategy: 'MAX' | 'SUM' }[],
        preTrial: new Map<string, number>(),
        askedFor: [] as string[]
    };
});
vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        getListingAccessPorts: () => ({
            loadFacts: async () => ({
                facts: state.owner
                    ? {
                          ownerId: state.owner,
                          publicationStatus: state.status,
                          businessLines: ['standard']
                      }
                    : null,
                ownerId: state.owner
            }),
            billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
            listingLimitDelta: async () => [],
            preTrialDraftLimits: async () => state.preTrial,
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) => {
                state.askedFor.push(userId);
                return rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: state.entries
                });
            }
        })
    };
});
// One `ServiceError` for the source and the `/types` entry (see units.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { unitGroupMediaService, unitReadService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);

const now = new Date('2026-12-27T12:00:00.000Z');
const media = {
    id: PHOTO,
    accommodationId: LISTING,
    unitGroupId: GROUP,
    url: IMAGE,
    moderationState: 'APPROVED',
    state: 'visible',
    isFeatured: false,
    sortOrder: 0,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null
};
const add = vi.spyOn(unitGroupMediaService, 'add');
const reorder = vi.spyOn(unitGroupMediaService, 'reorder');
const list = vi.spyOn(unitReadService, 'listGroupPhotos');
const count = vi.mocked(accommodationMediaModel.findByAccommodation);

function request(
    method: string,
    path: string,
    body?: unknown,
    actor: Record<string, unknown> = { id: OWNER, permissions: [] }
) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', { roles: [], emailVerified: true, ...actor } as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(path, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
}
const photosPath = `/${LISTING}/unit-groups/${GROUP}/media`;
const upload = (actor?: Record<string, unknown>) =>
    request('POST', photosPath, { url: IMAGE }, actor);
const errorOf = async (response: Response) =>
    ((await response.json()) as { error: Record<string, unknown> }).error;

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.status = 'PUBLISHED';
    state.entries = [
        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
        { key: 'max_photos_per_accommodation', value: 15, strategy: 'SUM' },
        { key: 'max_photos_per_unit', value: 5, strategy: 'SUM' }
    ];
    state.preTrial = new Map();
    state.askedFor = [];
    count.mockResolvedValue({ items: [], total: 0 });
    add.mockResolvedValue({ data: { media: media as never } });
    reorder.mockResolvedValue({ data: { mediaIds: [PHOTO] } });
    list.mockImplementation(async ({ state: photoState }) => ({
        data: photoState === 'archived' ? [] : [media as never]
    }));
});

describe('GET /:id/unit-groups/:groupId/media', () => {
    const read = async (actor?: Record<string, unknown>) => {
        const response = await request('GET', photosPath, undefined, actor);
        return { status: response.status, body: (await response.json()) as { data?: unknown } };
    };

    it('answers the photos with their state, and the maximum that refuses an upload', async () => {
        list.mockImplementation(async ({ state: photoState }) => ({
            data:
                photoState === 'archived' ? [] : [{ ...media, moderationState: 'PENDING' } as never]
        }));

        expect(await read()).toMatchObject({
            status: 200,
            body: {
                data: {
                    media: [{ id: PHOTO, unitGroupId: GROUP, moderationState: 'PENDING' }],
                    maxPhotos: 5
                }
            }
        });
        const input = {
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            groupId: GROUP
        };
        expect(list.mock.calls).toEqual([[input], [{ ...input, state: 'archived' }]]);
    });

    it('adds the archived photos apart, and no field when there are none', async () => {
        expect((await read()).body.data).not.toHaveProperty('archivedMedia');

        list.mockImplementation(async ({ state: photoState }) => ({
            data:
                photoState === 'archived'
                    ? [{ ...media, state: 'archived', archivedAt: now } as never]
                    : []
        }));

        expect((await read()).body.data).toMatchObject({
            media: [],
            archivedMedia: [{ id: PHOTO, state: 'archived' }]
        });
    });

    it.each([
        ['null without a maximum', UNLIMITED_LIMIT_VALUE, null],
        ['0 when the plan has no photos of units', undefined, 0]
    ])('answers %s', async (_name, value, expected) => {
        state.entries = state.entries.flatMap((entry) =>
            entry.key === 'max_photos_per_unit' ? (value ? [{ ...entry, value }] : []) : [entry]
        );

        expect((await read()).body.data).toMatchObject({ maxPhotos: expected });
    });

    it('reads the maximum of the owner when staff looks', async () => {
        const { status } = await read({
            id: SUPPORT,
            permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
        });

        expect(status).toBe(200);
        expect(new Set(state.askedFor)).toEqual(new Set([OWNER]));
    });

    it('answers 404 to a group of another listing', async () => {
        list.mockResolvedValue({ error: new ServiceError('NOT_FOUND' as never, 'Not found') });

        expect((await read()).status).toBe(404);
    });
});

describe('POST /:id/unit-groups/:groupId/media', () => {
    it('hands the service the own image, without the state the caller chose, and the cap', async () => {
        const response = await request('POST', photosPath, {
            url: IMAGE,
            caption: 'Living',
            moderationState: 'APPROVED'
        });

        expect(response.status).toBe(201);
        expect(((await response.json()) as { data: unknown }).data).toMatchObject({
            media: { id: PHOTO, unitGroupId: GROUP, sortOrder: 0 }
        });
        expect(add).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            groupId: GROUP,
            media: { url: IMAGE, caption: 'Living', publicId: `${FOLDER}/gallery/abc` },
            maxPhotos: 5
        });
    });

    it('counts every visible photo of the group, its cover too, and none of the listing', async () => {
        await upload();

        expect(count.mock.calls).toEqual([
            [
                {
                    accommodationId: LISTING,
                    owner: { unitGroupId: GROUP },
                    state: 'visible',
                    pageSize: 1
                }
            ]
        ]);
    });

    it('refuses the sixth photo with the cap of the group (AC-3.2, AC-15.8)', async () => {
        count.mockResolvedValue({ items: [], total: 5 });

        const response = await upload();

        expect(response.status).toBe(403);
        expect(await errorOf(response)).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 }
        });
        expect(add).not.toHaveBeenCalled();
    });

    it('answers the same when the cap is reached under the lock (AC-3.3)', async () => {
        const details = { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 };
        add.mockResolvedValue({
            error: new ServiceError('LIMIT_REACHED' as never, 'Limit reached', details)
        });

        const response = await upload();

        expect(response.status).toBe(403);
        expect(await errorOf(response)).toMatchObject({ code: 'LIMIT_REACHED', details });
    });

    it('lets a draft before the trial have five, and no more (AC-15.7)', async () => {
        state.status = 'DRAFT';
        state.entries = state.entries.filter(({ key }) => key !== 'max_photos_per_unit');
        state.preTrial = new Map([['max_photos_per_unit', 5]]);
        count.mockResolvedValue({ items: [], total: 4 });

        const fifth = await upload();
        count.mockResolvedValue({ items: [], total: 5 });
        const sixth = await upload();

        expect(fifth.status).toBe(201);
        expect(add).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ maxPhotos: 5 }));
        expect(sixth.status).toBe(403);
    });

    it('uses the cap of the owner when support uploads', async () => {
        const response = await upload({
            id: SUPPORT,
            permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
        });

        expect(response.status).toBe(201);
        expect(new Set(state.askedFor)).toEqual(new Set([OWNER]));
        expect(add).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ maxPhotos: 5 }));
    });

    it.each([
        ['an image from somewhere else', { url: 'https://example.com/a.jpg' }],
        ['an unknown field', { url: IMAGE, unitGroupId: GROUP }],
        ['no image', {}]
    ])('answers 400 to %s', async (_name, body) => {
        const response = await request('POST', photosPath, body);

        expect(response.status).toBe(400);
        expect((await errorOf(response)).code).toBe('VALIDATION_ERROR');
        expect(add).not.toHaveBeenCalled();
    });
});

describe('PUT /:id/unit-groups/:groupId/media/order', () => {
    it('hands the service the new order', async () => {
        const response = await request('PUT', `${photosPath}/order`, { mediaIds: [PHOTO] });

        expect(response.status).toBe(200);
        expect(reorder).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            groupId: GROUP,
            mediaIds: [PHOTO]
        });
    });

    it('answers 400 to a list with something that is not an id', async () => {
        const response = await request('PUT', `${photosPath}/order`, { mediaIds: ['x'] });

        expect(response.status).toBe(400);
        expect(reorder).not.toHaveBeenCalled();
    });
});

describe.each([
    ['GET', photosPath, undefined],
    ['POST', photosPath, { url: IMAGE }],
    ['PUT', `${photosPath}/order`, { mediaIds: [PHOTO] }]
])('%s %s, refused before the service', (method, path, body) => {
    it('answers 401 to a guest and 404 to somebody else', async () => {
        const guest = await request(method, path, body, { ...createGuestActor() });
        const stranger = await request(method, path, body, { id: SUPPORT, permissions: [] });
        state.owner = null;
        const missing = await request(method, path, body);

        expect([guest.status, stranger.status, missing.status]).toEqual([401, 404, 404]);
        expect(list).not.toHaveBeenCalled();
        expect(add).not.toHaveBeenCalled();
        expect(reorder).not.toHaveBeenCalled();
    });
});

describe('the cover of the listing', () => {
    it('refuses a photo of a group with its code and status (AC-3.6)', async () => {
        vi.spyOn(AccommodationService.prototype, 'setFeaturedMedia').mockResolvedValue({
            error: new ServiceError(
                'UNIT_PHOTO_CANNOT_BE_COVER' as never,
                'The photo of a unit cannot be the cover of the listing',
                undefined,
                'UNIT_PHOTO_CANNOT_BE_COVER'
            )
        });

        const response = await request('PUT', `/${LISTING}/media/${PHOTO}/featured`);

        expect(response.status).toBe(422);
        expect(await errorOf(response)).toMatchObject({ code: 'UNIT_PHOTO_CANNOT_BE_COVER' });
    });
});

describe('POST /:id/unit-groups/:groupId/media/:mediaId/restore', () => {
    const restore = vi.spyOn(AccommodationService.prototype, 'restoreMedia');
    const send = () => request('POST', `${photosPath}/${PHOTO}/restore`);

    beforeEach(() => {
        restore.mockResolvedValue({ data: { media: media as never } });
    });

    it('asks for the photo of that group, with the cap an upload is judged with', async () => {
        const response = await send();

        expect(response.status).toBe(201);
        expect(await response.json()).toMatchObject({
            data: { media: { id: PHOTO, unitGroupId: GROUP } }
        });
        expect(restore).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ id: OWNER }),
            { accommodationId: LISTING, mediaId: PHOTO },
            undefined,
            { maxUnitPhotos: 5, unitGroupId: GROUP }
        );
    });

    it('answers a full group with 403 LIMIT_REACHED and its details', async () => {
        const details = { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 };
        restore.mockResolvedValue({
            error: new ServiceError('LIMIT_REACHED' as never, 'Limit reached', details)
        });

        const response = await send();

        expect(response.status).toBe(403);
        expect(await errorOf(response)).toMatchObject({ code: 'LIMIT_REACHED', details });
    });

    it('answers 404 to the listing of somebody else, before the service', async () => {
        state.owner = SUPPORT;

        expect((await send()).status).toBe(404);
        expect(restore).not.toHaveBeenCalled();
    });
});
