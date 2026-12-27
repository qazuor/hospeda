/**
 * The owner's routes for the common areas (HOS-4473): who reaches them, what they answer, and the
 * area of a photo on its way to the service. The cap of 30, the photos and the deletion are in
 * `packages/service-core/test/integration/services/common-area-photos.integration.test.ts`.
 */
import { accommodationMediaModel } from '@repo/db';
import { AccommodationService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const AREA = '44444444-4444-4444-8444-444444444444';
const PHOTO = '55555555-5555-4555-8555-555555555555';
const IMAGE = `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/accommodations/${LISTING}/gallery/abc.jpg`;

const state = vi.hoisted(() => {
    // Before any import: the shared setup validates the environment once.
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
    return {
        owner: '' as string | null,
        status: 'DRAFT',
        entries: [] as { key: string; value: number; strategy: 'MAX' | 'SUM' }[]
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
            preTrialDraftLimits: async () => new Map(),
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) => {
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
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { commonAreaService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);

const now = new Date('2026-12-27T12:00:00.000Z');
const answered = {
    id: AREA,
    kind: 'POOL',
    name: 'Pileta',
    description: null,
    schedule: 'De 9 a 21',
    isPaidExtra: false,
    sortOrder: 0
};
const row = { ...answered, accommodationId: LISTING, createdById: OWNER, createdAt: now };
const spies = {
    list: vi.spyOn(commonAreaService, 'list'),
    create: vi.spyOn(commonAreaService, 'create'),
    patch: vi.spyOn(commonAreaService, 'patch'),
    remove: vi.spyOn(commonAreaService, 'remove')
};
const input = { kind: 'POOL', name: 'Pileta', schedule: 'De 9 a 21' };
const AREAS = `/${LISTING}/common-areas`;
const ROUTES = [
    { name: 'list', method: 'GET', path: AREAS, body: undefined, status: 200 },
    { name: 'create', method: 'POST', path: AREAS, body: input, status: 201 },
    {
        name: 'patch',
        method: 'PATCH',
        path: `${AREAS}/${AREA}`,
        body: { schedule: null },
        status: 200
    },
    { name: 'remove', method: 'DELETE', path: `${AREAS}/${AREA}`, body: undefined, status: 200 }
] as const;

function request(method: string, path: string, body?: unknown) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', {
            id: OWNER,
            roles: [],
            permissions: [],
            emailVerified: true
        } as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(path, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
}
const dataOf = async (response: Response) => ((await response.json()) as { data: unknown }).data;

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.status = 'PUBLISHED';
    state.entries = [
        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
        { key: 'max_photos_per_accommodation', value: 15, strategy: 'SUM' }
    ];
    spies.list.mockResolvedValue({
        data: { commonAreas: [{ area: row as never, mediaIds: [PHOTO] }] }
    });
    spies.create.mockResolvedValue({ data: row as never });
    spies.patch.mockResolvedValue({ data: row as never });
    spies.remove.mockResolvedValue({ data: { id: AREA } });
    vi.mocked(accommodationMediaModel.findByAccommodation).mockResolvedValue({
        items: [],
        total: 0
    });
});

describe.each(ROUTES)('$method $path', ({ name, method, path, body, status }) => {
    it('reaches the service with the listing of the path', async () => {
        expect((await request(method, path, body)).status).toBe(status);
        expect(spies[name]).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                actor: expect.objectContaining({ id: OWNER }),
                accommodationId: LISTING
            })
        );
    });

    it('answers 404 for a listing of somebody else or that does not exist', async () => {
        for (const listingOwner of [STRANGER, null]) {
            state.owner = listingOwner;
            expect((await request(method, path, body)).status).toBe(404);
        }
        expect(spies[name]).not.toHaveBeenCalled();
    });

    it.each([
        ['NOT_FOUND', 404],
        ['FAMILY_HAS_NO_UNITS', 422],
        ['VALIDATION_ERROR', 400]
    ])('keeps the refusal %s as %i', async (code, expected) => {
        spies[name].mockResolvedValue({
            error: new ServiceError(code as never, 'refused', undefined, code)
        } as never);

        const response = await request(method, path, body);

        expect(response.status).toBe(expected);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(code);
    });

    it(
        method === 'GET' ? 'stays open without a plan' : 'needs a plan that lets the owner edit',
        async () => {
            state.entries = [];
            expect((await request(method, path, body)).status).toBe(method === 'GET' ? 200 : 403);
        }
    );
});

describe('what they receive and answer', () => {
    it('only the columns the owner uses', async () => {
        expect(await dataOf(await request('GET', AREAS))).toEqual({
            commonAreas: [{ ...answered, mediaIds: [PHOTO] }]
        });
        expect(await dataOf(await request('POST', AREAS, input))).toEqual(answered);
        expect(await dataOf(await request('DELETE', `${AREAS}/${AREA}`))).toEqual({
            success: true
        });
    });

    it('an edit carries only what was sent, without the default of the creation', async () => {
        await request('POST', AREAS, input);
        await request('PATCH', `${AREAS}/${AREA}`, { schedule: null });

        expect(spies.create.mock.calls[0]?.[0].data).toEqual({ ...input, isPaidExtra: false });
        expect(spies.patch.mock.calls[0]?.[0]).toMatchObject({ areaId: AREA });
        expect(spies.patch.mock.calls[0]?.[0].data).toEqual({ schedule: null });
    });

    it('answers 400 to a kind that does not exist, an unknown field and a bad id', async () => {
        for (const [method, path, body] of [
            ['POST', AREAS, { ...input, kind: 'HELIPAD' }],
            ['POST', AREAS, { ...input, sortOrder: 3 }],
            ['PATCH', `${AREAS}/${AREA}`, { accommodationId: LISTING }],
            ['DELETE', `${AREAS}/not-a-uuid`, undefined]
        ] as const) {
            expect((await request(method, path, body)).status).toBe(400);
        }
    });
});

describe('the area of a photo', () => {
    const media = {
        id: PHOTO,
        accommodationId: LISTING,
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
    const getById = vi.spyOn(AccommodationService.prototype, 'getById');
    const addMedia = vi.spyOn(AccommodationService.prototype, 'addMedia');
    const updateMedia = vi.spyOn(AccommodationService.prototype, 'updateMedia');

    beforeEach(() => {
        getById.mockResolvedValue({ data: { id: LISTING, family: 'COMPLEX' } } as never);
        addMedia.mockResolvedValue({ data: { media } } as never);
        updateMedia.mockResolvedValue({ data: { media } } as never);
    });

    it('reaches the service when a photo is added, with the general cap', async () => {
        const response = await request('POST', `/${LISTING}/media`, {
            url: IMAGE,
            commonAreaId: AREA
        });

        expect(response.status).toBe(201);
        expect(addMedia.mock.calls[0]?.[1].media).toMatchObject({ url: IMAGE, commonAreaId: AREA });
        expect(addMedia.mock.calls[0]?.[3]).toEqual({ maxPhotos: 15 });
    });

    it('a common listing is asked for nothing else', async () => {
        getById.mockResolvedValue({ data: { id: LISTING, family: 'SINGLE' } } as never);

        await request('POST', `/${LISTING}/media`, { url: IMAGE });

        expect(addMedia.mock.calls[0]?.[3]).toBeUndefined();
        expect(addMedia.mock.calls[0]?.[1].media).not.toHaveProperty('commonAreaId');
    });

    it('the cap reached under the lock keeps its key and its counts', async () => {
        const details = {
            limitKey: 'max_photos_per_accommodation',
            currentCount: 15,
            maxAllowed: 15
        };
        addMedia.mockResolvedValue({
            error: new ServiceError('LIMIT_REACHED' as never, 'Limit reached', details)
        } as never);
        const response = await request('POST', `/${LISTING}/media`, { url: IMAGE });

        expect(response.status).toBe(403);
        expect(((await response.json()) as { error: unknown }).error).toMatchObject({
            code: 'LIMIT_REACHED',
            details
        });
    });

    it.each([[AREA], [null]])('reaches the service when a photo is edited: %s', async (value) => {
        const path = `/${LISTING}/media/${PHOTO}`;
        expect((await request('PATCH', path, { commonAreaId: value })).status).toBe(200);
        expect(updateMedia.mock.calls[0]?.[1]).toMatchObject({ commonAreaId: value });
    });

    it('stays undefined when it is not sent, so the photo keeps its area', async () => {
        await request('PATCH', `/${LISTING}/media/${PHOTO}`, { alt: 'Frente' });
        expect(updateMedia.mock.calls[0]?.[1].commonAreaId).toBeUndefined();
    });
});
