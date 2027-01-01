/**
 * The unit routes of the team (HOS-4051): the permission comes before anything is looked for
 * (AC-19.3), each family asks for its own, whose plan is asked for the caps, and that every write
 * runs under the support authorization its record comes from (AC-19.2). What they save is in
 * `test/integration/listing-publication/admin-unit-routes*.integration.test.ts`.
 */
import { accommodationMediaModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { AccommodationService, resolveAdministrativeAuthorization } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const TEAM = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const MISSING = '44444444-4444-4444-8444-444444444444';
const GROUP = '55555555-5555-4555-8555-555555555555';
const UNIT = '66666666-6666-4666-8666-666666666666';
const AREA = '77777777-7777-4777-8777-777777777777';
const PHOTO = '88888888-8888-4888-8888-888888888888';
const IMAGE = `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/accommodations/${LISTING}/gallery/abc.jpg`;

const state = vi.hoisted(() => {
    // Before any import: the shared setup validates the environment once.
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
    return {
        facts: vi.fn(),
        askedFor: [] as string[],
        entries: [] as { key: string; value: number; strategy: 'MAX' | 'SUM' }[]
    };
});
vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        getListingAccessPorts: () => ({
            loadFacts: state.facts,
            billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
            listingLimitDelta: async () => [],
            preTrialDraftLimits: async () => new Map(),
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) => {
                state.askedFor.push(userId);
                return rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: true,
                    inheritsTouristVip: false,
                    // Only the owner has a plan.
                    entries: userId === '11111111-1111-4111-8111-111111111111' ? state.entries : []
                });
            }
        })
    };
});
// One `ServiceError` for the source and the `/types` entry (see protected/units.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));
vi.mock('../../../../src/services/listing-publication/unit-visibility.service', () => ({
    changeUnitVisibility: vi.fn()
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { adminAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/admin/index.js'
);
const { changeUnitVisibility } = await import(
    '../../../../src/services/listing-publication/unit-visibility.service.js'
);
const shared = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);

const {
    ACCESS_PANEL_ADMIN,
    ACCOMMODATION_GALLERY_MANAGE,
    ACCOMMODATION_OCCUPANCY_MANAGE,
    ACCOMMODATION_OCCUPANCY_VIEW,
    ACCOMMODATION_UPDATE_ANY,
    ACCOMMODATION_UPDATE_OWN,
    ACCOMMODATION_VIEW_ALL,
    LISTING_FOREIGN_CONTENT_EDIT
} = PermissionEnum;

const services = {
    listUnits: vi.spyOn(shared.unitReadService, 'list'),
    listAreas: vi.spyOn(shared.commonAreaService, 'list'),
    listPhotos: vi.spyOn(shared.unitReadService, 'listGroupPhotos'),
    setUnitNoun: vi.spyOn(shared.unitGroupService, 'setUnitNoun'),
    createGroup: vi.spyOn(shared.unitGroupService, 'create'),
    orderGroups: vi.spyOn(shared.unitGroupService, 'reorder'),
    patchGroup: vi.spyOn(shared.unitGroupService, 'patch'),
    deleteGroup: vi.spyOn(shared.unitDeletionService, 'deleteGroup'),
    addUnits: vi.spyOn(shared.unitService, 'addToGroup'),
    patchUnit: vi.spyOn(shared.unitService, 'patch'),
    deleteUnit: vi.spyOn(shared.unitDeletionService, 'deleteUnit'),
    changeVisibility: vi.mocked(changeUnitVisibility),
    createArea: vi.spyOn(shared.commonAreaService, 'create'),
    patchArea: vi.spyOn(shared.commonAreaService, 'patch'),
    removeArea: vi.spyOn(shared.commonAreaService, 'remove'),
    addPhoto: vi.spyOn(shared.unitGroupMediaService, 'add'),
    orderPhotos: vi.spyOn(shared.unitGroupMediaService, 'reorder'),
    applyBatch: vi.spyOn(shared.unitOccupancyService, 'applyBatch')
};
type Service = keyof typeof services;

const group = {
    name: 'Para 4',
    saleMode: 'UNIT',
    price: 100,
    currency: 'ARS',
    capacity: 4,
    bedrooms: 1,
    bathrooms: 1,
    unitCount: 2
};
const night = { from: '2099-01-10', to: '2099-01-11' };

/** Every route: what it asks for, a body it takes, and what it calls. */
const READS: readonly [string, string, undefined, PermissionEnum, Service][] = [
    ['GET', '/units', undefined, ACCOMMODATION_VIEW_ALL, 'listUnits'],
    ['GET', '/common-areas', undefined, ACCOMMODATION_VIEW_ALL, 'listAreas'],
    ['GET', `/unit-groups/${GROUP}/media`, undefined, ACCOMMODATION_VIEW_ALL, 'listPhotos']
];
const WRITES: readonly [string, string, unknown, PermissionEnum, Service][] = [
    ['PUT', '/unit-noun', { unitNoun: 'CABIN' }, ACCOMMODATION_UPDATE_ANY, 'setUnitNoun'],
    ['POST', '/unit-groups', group, ACCOMMODATION_UPDATE_ANY, 'createGroup'],
    ['PUT', '/unit-groups/order', { groupIds: [GROUP] }, ACCOMMODATION_UPDATE_ANY, 'orderGroups'],
    [
        'PATCH',
        `/unit-groups/${GROUP}`,
        { version: 1, name: 'Otro' },
        ACCOMMODATION_UPDATE_ANY,
        'patchGroup'
    ],
    ['DELETE', `/unit-groups/${GROUP}`, undefined, ACCOMMODATION_UPDATE_ANY, 'deleteGroup'],
    ['POST', `/unit-groups/${GROUP}/units`, { count: 1 }, ACCOMMODATION_UPDATE_ANY, 'addUnits'],
    [
        'POST',
        '/units/visibility',
        { publish: [UNIT], hide: [] },
        ACCOMMODATION_UPDATE_ANY,
        'changeVisibility'
    ],
    ['PATCH', `/units/${UNIT}`, { name: 'Uno' }, ACCOMMODATION_UPDATE_ANY, 'patchUnit'],
    ['DELETE', `/units/${UNIT}`, undefined, ACCOMMODATION_UPDATE_ANY, 'deleteUnit'],
    [
        'POST',
        '/common-areas',
        { kind: 'POOL', name: 'Pileta' },
        ACCOMMODATION_UPDATE_ANY,
        'createArea'
    ],
    ['PATCH', `/common-areas/${AREA}`, { name: 'Pileta' }, ACCOMMODATION_UPDATE_ANY, 'patchArea'],
    ['DELETE', `/common-areas/${AREA}`, undefined, ACCOMMODATION_UPDATE_ANY, 'removeArea'],
    [
        'POST',
        `/unit-groups/${GROUP}/media`,
        { url: IMAGE },
        ACCOMMODATION_GALLERY_MANAGE,
        'addPhoto'
    ],
    [
        'PUT',
        `/unit-groups/${GROUP}/media/order`,
        { mediaIds: [PHOTO] },
        ACCOMMODATION_GALLERY_MANAGE,
        'orderPhotos'
    ],
    [
        'POST',
        '/units/occupancy/batch',
        { unitIds: [UNIT], ...night, action: 'block' },
        ACCOMMODATION_OCCUPANCY_MANAGE,
        'applyBatch'
    ]
];
const ROUTES = [...READS, ...WRITES];
/** Everything somebody of the team may have, but the permission of the route. */
const ALL = [
    ACCOMMODATION_VIEW_ALL,
    ACCOMMODATION_OCCUPANCY_VIEW,
    ACCOMMODATION_UPDATE_ANY,
    ACCOMMODATION_GALLERY_MANAGE,
    ACCOMMODATION_OCCUPANCY_MANAGE,
    LISTING_FOREIGN_CONTENT_EDIT
];

async function call(input: {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown;
    readonly permissions?: readonly PermissionEnum[];
    readonly actor?: object;
    readonly listing?: string;
}) {
    const { method, path, body, permissions = ALL, listing = LISTING } = input;
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set(
            'actor',
            (input.actor ?? {
                id: TEAM,
                roles: [],
                emailVerified: true,
                permissions: [ACCESS_PANEL_ADMIN, ...permissions]
            }) as never
        );
        return next();
    });
    app.route('/', adminAccommodationRoutes);
    const response = await app.request(`/${listing}${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const { data, error } = (await response.json()) as {
        data?: Record<string, unknown>;
        error?: { code: string; reason?: string; details?: unknown };
    };
    return { status: response.status, data, error };
}
const reached = () => Object.values(services).some((service) => service.mock.calls.length > 0);
const refusal = (code: string, details?: unknown) =>
    new ServiceError(code as never, 'Refused', details, code);

/** The support authorization each call to a service ran under. */
let scopes: unknown[] = [];

beforeEach(() => {
    vi.clearAllMocks();
    scopes = [];
    state.askedFor = [];
    state.entries = [
        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
        { key: 'can_use_calendar', value: 1, strategy: 'MAX' },
        { key: 'max_photos_per_unit', value: 5, strategy: 'SUM' }
    ];
    state.facts.mockImplementation(async ({ listingId }: { listingId: string }) =>
        listingId === LISTING
            ? {
                  facts: {
                      ownerId: OWNER,
                      publicationStatus: 'PUBLISHED',
                      businessLines: ['standard']
                  },
                  ownerId: OWNER
              }
            : { facts: null, ownerId: null }
    );
    // Each one refuses: these tests look at how it is called, not at what it saves.
    for (const [name, service] of Object.entries(services)) {
        (service as ReturnType<typeof vi.fn>).mockImplementation(async () => {
            scopes.push(resolveAdministrativeAuthorization().authorization ?? null);
            if (name === 'changeVisibility') throw refusal('LAST_OPERATIVE_UNIT');
            return { error: refusal('LAST_OPERATIVE_UNIT') };
        });
    }
    vi.mocked(accommodationMediaModel.findByAccommodation).mockResolvedValue({
        items: [],
        total: 0
    });
});

describe('without the permission of the route (AC-19.3)', () => {
    it.each(
        ROUTES
    )('%s /:id%s answers the same 403 whether the listing exists or not, and before looking at the request', async (method, path, body, permission) => {
        const permissions = ALL.filter((held) => held !== permission);
        const answers = [
            await call({ method, path, body, permissions }),
            await call({ method, path, body, permissions, listing: MISSING }),
            await call({ method, path, body, permissions, listing: 'not-an-id' }),
            ...(method === 'GET' || method === 'DELETE'
                ? []
                : [await call({ method, path, body: { bad: true }, permissions })])
        ];

        expect(answers[0]).toMatchObject({ status: 403, error: { code: 'FORBIDDEN' } });
        for (const answer of answers) expect(answer).toEqual(answers[0]);
        expect(state.facts).not.toHaveBeenCalled();
        expect(reached()).toBe(false);
    });

    it.each(
        WRITES
    )('%s /:id%s asks for the edit of somebody else’s listing before looking for it', async (method, path, body) => {
        const permissions = ALL.filter((held) => held !== LISTING_FOREIGN_CONTENT_EDIT);
        const existing = await call({ method, path, body, permissions });
        const missing = await call({ method, path, body, permissions, listing: MISSING });

        expect(existing).toMatchObject({ status: 403, error: { code: 'FORBIDDEN' } });
        expect(missing).toEqual(existing);
        expect(state.facts).not.toHaveBeenCalled();
    });

    it.each(
        ROUTES
    )('%s /:id%s is closed to a guest and to the owner of the listing', async (method, path, body) => {
        const guest = await call({ method, path, body, actor: createGuestActor() });
        // What a HOST holds: the photos and the calendar of its own listings, and no panel.
        const host = await call({
            method,
            path,
            body,
            actor: {
                id: OWNER,
                roles: [],
                emailVerified: true,
                permissions: [
                    ACCOMMODATION_UPDATE_OWN,
                    ACCOMMODATION_GALLERY_MANAGE,
                    ACCOMMODATION_OCCUPANCY_MANAGE,
                    ACCOMMODATION_OCCUPANCY_VIEW
                ]
            }
        });

        expect([guest.status, host.status]).toEqual([401, 403]);
        expect(reached()).toBe(false);
    });
});

describe('with the permission', () => {
    it.each(
        WRITES
    )('%s /:id%s needs nothing else, answers 404 to a missing listing and runs as support', async (method, path, body, permission, service) => {
        const permissions = [permission, LISTING_FOREIGN_CONTENT_EDIT];

        const missing = await call({ method, path, body, permissions, listing: MISSING });
        expect(missing).toMatchObject({ status: 404, error: { code: 'NOT_FOUND' } });
        expect(reached()).toBe(false);

        const refused = await call({ method, path, body, permissions });
        expect(refused).toMatchObject({ status: 409, error: { code: 'LAST_OPERATIVE_UNIT' } });
        expect(services[service]).toHaveBeenCalledOnce();
        expect(services[service]).toHaveBeenCalledWith(
            expect.objectContaining({
                actor: expect.objectContaining({ id: TEAM }),
                accommodationId: LISTING
            })
        );
        expect(scopes).toEqual([{ action: 'ACC_15', subjectId: OWNER }]);
    });

    it.each(
        READS
    )('%s /:id%s reads without any authorization of support', async (method, path, body, permission, service) => {
        await call({ method, path, body, permissions: [permission] });

        expect(services[service]).toHaveBeenCalledOnce();
        expect(scopes).toEqual([null]);
    });

    it.each(
        WRITES.filter(([method]) => method !== 'DELETE')
    )('%s /:id%s answers 400 to a body it does not take, before looking for the listing', async (method, path) => {
        const answer = await call({ method, path, body: { bad: true }, listing: MISSING });

        expect(answer).toMatchObject({ status: 400, error: { code: 'VALIDATION_ERROR' } });
        expect(state.facts).not.toHaveBeenCalled();
    });

    it.each([
        [`/units/${UNIT}`, 'deleteUnit'],
        [`/unit-groups/${GROUP}`, 'deleteGroup']
    ] as const)('DELETE /:id%s asks with the token, and takes it back', async (path, service) => {
        const occupancyToken = 'a'.repeat(64);
        const details = { ranges: [], total: 1, occupancyToken };
        services[service].mockResolvedValue({
            error: refusal('UNIT_HAS_FUTURE_OCCUPANCY', details)
        } as never);

        const asked = await call({ method: 'DELETE', path });
        expect(asked).toMatchObject({
            status: 409,
            error: { code: 'UNIT_HAS_FUTURE_OCCUPANCY', details }
        });

        await call({ method: 'DELETE', path: `${path}?occupancyToken=${occupancyToken}` });
        expect(services[service]).toHaveBeenLastCalledWith(
            expect.objectContaining({ occupancyToken })
        );
    });
});

describe('the photos of a group', () => {
    const upload = (body: unknown = { url: IMAGE }) =>
        call({ method: 'POST', path: `/unit-groups/${GROUP}/media`, body });

    it('uses the cap of the owner, never the one of who uploads', async () => {
        await upload();

        expect(services.addPhoto).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ groupId: GROUP, maxPhotos: 5 })
        );
        expect(new Set(state.askedFor)).toEqual(new Set([OWNER]));
    });

    it('refuses a full group with the cap of the owner', async () => {
        vi.mocked(accommodationMediaModel.findByAccommodation).mockResolvedValue({
            items: [],
            total: 5
        });

        expect(await upload()).toMatchObject({
            status: 403,
            error: {
                code: 'LIMIT_REACHED',
                details: { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 }
            }
        });
        expect(services.addPhoto).not.toHaveBeenCalled();
    });

    it('takes only an image uploaded to that listing', async () => {
        expect(await upload({ url: 'https://example.com/a.jpg' })).toMatchObject({
            status: 400,
            error: { code: 'VALIDATION_ERROR' }
        });
        expect(services.addPhoto).not.toHaveBeenCalled();
    });
});

it('a plan without the calendar closes the occupancy of its units to the team too', async () => {
    state.entries = state.entries.filter(({ key }) => key !== 'can_use_calendar');

    const answer = await call({
        method: 'POST',
        path: '/units/occupancy/batch',
        body: { unitIds: [UNIT], ...night, action: 'free' }
    });

    expect(answer.status).toBe(403);
    expect(services.applyBatch).not.toHaveBeenCalled();
});

describe('taking away a photo from the panel', () => {
    it.each([
        ['POST', `/media/${PHOTO}/archive`, 'archiveMedia'],
        ['DELETE', `/media/${PHOTO}`, 'removeMedia']
    ] as const)('%s /:id%s says what a published group would lose', async (method, path, name) => {
        vi.spyOn(AccommodationService.prototype, name).mockResolvedValue({
            error: refusal('PUBLISHED_UNIT_REQUIREMENT', { missing: ['photo'] })
        } as never);

        expect(await call({ method, path })).toMatchObject({
            status: 409,
            error: {
                code: 'PUBLISHED_UNIT_REQUIREMENT',
                reason: 'PUBLISHED_UNIT_REQUIREMENT',
                details: { missing: ['photo'] }
            }
        });
    });
});
