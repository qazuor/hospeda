/**
 * The owner's routes for the units of a complex or hotel (HOS-4469): the order of the answers
 * (401, 403, 400, 404, business codes), every code with its complete `details`, and which path wins.
 * The rules and what they leave in the database are in
 * `packages/service-core/test/integration/services/unit-*.integration.test.ts`.
 */
import { getDb } from '@repo/db';
import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { AccommodationService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const UNIT = '55555555-5555-4555-8555-555555555555';

const state = vi.hoisted(() => ({
    owner: '' as string | null,
    status: 'DRAFT',
    entries: [] as { key: string; value: number; strategy: 'MAX' | 'SUM' }[]
}));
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
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: state.entries
                })
        })
    };
});

// The source and the `/types` entry load two copies of `ServiceError` under this vitest config. One
// class for both, so a refusal of the middleware is not read as a 500 (see unit-error-codes.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

// The real one, watched.
vi.mock('../../../../src/utils/listing-publication/repair-recalculation', async (original) => {
    const { recalculateAfterRepair } =
        await original<
            typeof import('../../../../src/utils/listing-publication/repair-recalculation')
        >();
    return { recalculateAfterRepair: vi.fn(recalculateAfterRepair) };
});

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { registerEntityFetcher } = await import('../../../../src/middlewares/ownership.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { recalculateAfterRepair } = await import(
    '../../../../src/utils/listing-publication/repair-recalculation.js'
);
const { unitGroupService, unitReadService, unitService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);

const group = {
    id: GROUP,
    accommodationId: LISTING,
    name: 'Para 4',
    description: null,
    saleMode: 'UNIT',
    bathroomKind: 'PRIVATE',
    priceMinor: 1999,
    currency: 'ARS',
    capacity: 4,
    bedrooms: null,
    bathrooms: 1,
    beds: [{ kind: 'DOUBLE', count: 1 }],
    areaM2: null,
    sortOrder: 0,
    version: 1,
    createdById: OWNER
};
const unit = {
    id: UNIT,
    accommodationId: LISTING,
    unitGroupId: GROUP,
    name: 'Cabaña 1',
    status: 'DRAFT',
    outOfService: false,
    sortOrder: 0,
    createdById: OWNER
};
const units = [unit] as never;
const amenityIds = [UNIT];
const owned = {
    ownerId: OWNER,
    family: 'COMPLEX' as const,
    unitNoun: 'CABIN' as const,
    plannedUnitCount: 12,
    groups: [
        {
            group: group as never,
            units,
            amenityIds,
            coverUrl: 'https://example.com/a.jpg',
            missing: ['bedrooms' as const]
        }
    ],
    publishedUnits: 3
};
const groupBody = { name: 'Para 4', unitCount: 6, price: 19.99 };

type ActorKind = 'owner' | 'guest' | 'unverified';
function request(method: string, path: string, body?: unknown, as: ActorKind = 'owner') {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        const actor =
            as === 'guest'
                ? createGuestActor()
                : {
                      id: OWNER,
                      roles: [],
                      permissions: [],
                      emailVerified: as === 'owner'
                  };
        ctx.set('actor', actor as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(path, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
}

const spies = {
    list: vi.spyOn(unitReadService, 'list'),
    setUnitNoun: vi.spyOn(unitGroupService, 'setUnitNoun'),
    create: vi.spyOn(unitGroupService, 'create'),
    reorder: vi.spyOn(unitGroupService, 'reorder'),
    patchGroup: vi.spyOn(unitGroupService, 'patch'),
    addToGroup: vi.spyOn(unitService, 'addToGroup'),
    patchUnit: vi.spyOn(unitService, 'patch')
};

/** Every route: a good request, what it asks the service, and a body it refuses. */
const ROUTES = [
    {
        spy: spies.list,
        method: 'GET',
        path: `/${LISTING}/units`,
        badPath: '/not-a-uuid/units',
        ok: 200,
        input: {}
    },
    {
        spy: spies.setUnitNoun,
        method: 'PUT',
        path: `/${LISTING}/unit-noun`,
        body: { unitNoun: 'APARTMENT' },
        bad: { unitNoun: 'TENT' },
        ok: 200,
        input: { unitNoun: 'APARTMENT' }
    },
    {
        spy: spies.create,
        method: 'POST',
        path: `/${LISTING}/unit-groups`,
        body: { ...groupBody, amenityIds: [UNIT] },
        bad: { ...groupBody, price: 0 },
        ok: 201,
        input: { data: expect.objectContaining(groupBody), amenityIds: [UNIT] }
    },
    {
        spy: spies.reorder,
        method: 'PUT',
        path: `/${LISTING}/unit-groups/order`,
        body: { groupIds: [GROUP] },
        bad: { groupIds: ['x'] },
        ok: 200,
        input: { groupIds: [GROUP] }
    },
    {
        spy: spies.patchGroup,
        method: 'PATCH',
        path: `/${LISTING}/unit-groups/${GROUP}`,
        body: { version: 1, price: 10.5, description: null },
        bad: { version: 1, capacity: 0 },
        ok: 200,
        input: {
            groupId: GROUP,
            data: { version: 1, price: 10.5, description: null },
            amenityIds: undefined
        }
    },
    {
        spy: spies.addToGroup,
        method: 'POST',
        path: `/${LISTING}/unit-groups/${GROUP}/units`,
        body: { count: 2 },
        bad: { count: 51 },
        ok: 201,
        input: { groupId: GROUP, count: 2 }
    },
    {
        spy: spies.patchUnit,
        method: 'PATCH',
        path: `/${LISTING}/units/${UNIT}`,
        body: { name: 'Coral' },
        bad: { status: 'PUBLISHED' },
        ok: 200,
        input: { unitId: UNIT, data: { name: 'Coral' } }
    }
] as const;

const noServiceRan = () => {
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
};

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.status = 'DRAFT';
    state.entries = [
        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
        { key: 'max_complex_units', value: 8, strategy: 'SUM' }
    ];
    spies.list.mockResolvedValue({ data: owned });
    spies.setUnitNoun.mockResolvedValue({ data: { unitNoun: 'APARTMENT' } });
    spies.create.mockResolvedValue({ data: { group: group as never, units, amenityIds } });
    spies.reorder.mockResolvedValue({ data: { groupIds: [GROUP] } });
    spies.patchGroup.mockResolvedValue({ data: { group: group as never, amenityIds } });
    spies.addToGroup.mockResolvedValue({ data: { units } });
    spies.patchUnit.mockResolvedValue({ data: unit as never });
});

describe.each(ROUTES)('$method $path', (route) => {
    const { spy, method, path, ok, input } = route;
    const body = 'body' in route ? route.body : undefined;
    const bad = 'bad' in route ? route.bad : undefined;
    const send = (as?: ActorKind) => request(method, path, body, as);

    it('answers the owner and asks only its own service, once', async () => {
        const response = await send();

        expect(response.status).toBe(ok);
        const calls = Object.values(spies).filter((other) => other.mock.calls.length > 0);
        expect(calls).toEqual([spy]);
        expect(spy).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            ...input
        });
    });

    it('answers 401 to a guest, before looking at the body', async () => {
        const response = await request(method, path, bad, 'guest');

        expect(response.status).toBe(401);
        noServiceRan();
    });

    it('answers 400 to a bad request, before looking for the listing (AC-2.5)', async () => {
        state.owner = STRANGER;
        const badPath = 'badPath' in route ? route.badPath : path;

        expect((await request(method, badPath, bad)).status).toBe(400);
        noServiceRan();
    });

    it('answers 404 for a listing of somebody else and for one that does not exist (AC-2.10)', async () => {
        const answers = [];
        for (const owner of [STRANGER, null]) {
            state.owner = owner;
            const response = await send();
            expect(response.status).toBe(404);
            answers.push((await response.json()).error);
        }
        expect(answers[0]).toEqual(answers[1]);
        noServiceRan();
    });

    it('answers 404 when the service does not find the row in that listing', async () => {
        spy.mockResolvedValue({
            error: new ServiceError('NOT_FOUND' as never, 'accommodationUnit not found')
        } as never);
        const response = await send();

        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe('NOT_FOUND');
    });

    if (method === 'GET') {
        it('stays open without a plan and without a verified email', async () => {
            state.status = 'PUBLISHED';
            state.entries = [];
            expect((await send()).status).toBe(200);
            expect((await send('unverified')).status).toBe(200);
        });
    } else {
        it('answers 403 without a verified email, before looking at the body', async () => {
            const response = await request(method, path, bad, 'unverified');

            expect(response.status).toBe(403);
            expect((await response.json()).error.code).toBe('EMAIL_NOT_VERIFIED');
            noServiceRan();
        });

        it('answers 403 when the plan does not let the owner edit', async () => {
            // Published: a draft may be edited before the trial, without any plan.
            state.status = 'PUBLISHED';
            state.entries = [];
            expect((await send()).status).toBe(403);
            noServiceRan();
        });
    }
});

describe('the end of a repair (AC-16.17)', () => {
    const patch = (body: object) => request('PATCH', `/${LISTING}/units/${UNIT}`, body);

    it('recalculates after the change, and a failure there still answers 200', async () => {
        const failure = vi.fn(() => {
            throw new Error('The database is gone');
        });
        spies.patchUnit.mockImplementation(async () => {
            vi.mocked(getDb).mockImplementationOnce(failure as never);
            return { data: { ...unit, repairEnded: true } as never };
        });
        const response = await patch({ outOfService: false });

        expect(response.status).toBe(200);
        expect((await response.json()).data).not.toHaveProperty('repairEnded');
        expect(failure).toHaveBeenCalledOnce();
        expect(recalculateAfterRepair).toHaveBeenCalledExactlyOnceWith({
            accommodationId: LISTING
        });
        expect(spies.patchUnit.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(recalculateAfterRepair).mock.invocationCallOrder[0] ?? 0
        );
    });

    it('does not recalculate when an already operational unit is patched', async () => {
        spies.patchUnit.mockResolvedValue({ data: { ...unit, repairEnded: false } as never });
        expect((await patch({ outOfService: false })).status).toBe(200);
        expect(recalculateAfterRepair).not.toHaveBeenCalled();
    });

    it('does not recalculate for a rename, a unit that goes out, or a refusal', async () => {
        await patch({ name: 'Coral' });
        await patch({ outOfService: true });
        spies.patchUnit.mockResolvedValue({
            error: new ServiceError('NOT_FOUND' as never, 'accommodationUnit not found')
        } as never);
        await patch({ outOfService: false });
        expect(recalculateAfterRepair).not.toHaveBeenCalled();
    });
});

describe('what they answer', () => {
    const ownerUnit = {
        id: UNIT,
        unitGroupId: GROUP,
        name: 'Cabaña 1',
        status: 'DRAFT',
        outOfService: false,
        sortOrder: 0
    };
    const { priceMinor: _minor, accommodationId: _id, createdById: _by, ...rest } = group;
    const ownerGroup = { ...rest, price: 19.99, amenityIds: [UNIT] };

    it('the read brings groups, units, price in pesos, cover, what is missing and the use of the plan', async () => {
        const { data } = await (await request('GET', `/${LISTING}/units`)).json();

        expect(data).toEqual({
            unitNoun: 'CABIN',
            plannedUnitCount: 12,
            groups: [
                {
                    ...ownerGroup,
                    units: [ownerUnit],
                    coverUrl: 'https://example.com/a.jpg',
                    missing: ['bedrooms']
                }
            ],
            usage: { limitKey: 'max_complex_units', published: 3, max: 8 }
        });
    });

    it('the maximum is null without a cap, 0 without a plan of the family, and of rooms in a hotel', async () => {
        const usage = async () =>
            (await (await request('GET', `/${LISTING}/units`)).json()).data.usage;

        state.entries = [
            { key: 'max_complex_units', value: UNLIMITED_LIMIT_VALUE, strategy: 'SUM' }
        ];
        expect((await usage()).max).toBeNull();
        state.entries = [];
        expect((await usage()).max).toBe(0);
        state.entries = [{ key: 'max_hotel_rooms', value: 20, strategy: 'SUM' }];
        spies.list.mockResolvedValue({ data: { ...owned, family: 'HOTEL' } });
        expect(await usage()).toEqual({ limitKey: 'max_hotel_rooms', published: 3, max: 20 });
    });

    it('the writes answer the group, the new units and the unit, without internal columns', async () => {
        const created = await request('POST', `/${LISTING}/unit-groups`, groupBody);
        const edited = await request('PATCH', `/${LISTING}/unit-groups/${GROUP}`, { version: 1 });
        const added = await request('POST', `/${LISTING}/unit-groups/${GROUP}/units`, { count: 1 });
        const renamed = await request('PATCH', `/${LISTING}/units/${UNIT}`, { name: 'Coral' });

        expect((await created.json()).data).toEqual({ ...ownerGroup, units: [ownerUnit] });
        expect((await edited.json()).data).toEqual(ownerGroup);
        expect((await added.json()).data).toEqual({ units: [ownerUnit] });
        expect((await renamed.json()).data).toEqual(ownerUnit);
    });
});

describe('every refusal keeps its code, reason and details', () => {
    it.each([
        ['patchUnit', 409, 'UNIT_NAME_TAKEN', { name: 'Coral' }],
        ['patchUnit', 409, 'LAST_OPERATIVE_UNIT', undefined],
        ['patchGroup', 409, 'STALE_VERSION', { currentVersion: 4 }],
        ['create', 422, 'BED_SALE_REQUIRES_HOTEL', undefined],
        ['create', 422, 'UNIT_COUNT_EXCEEDED', { max: 300 }],
        ['addToGroup', 422, 'UNIT_COUNT_EXCEEDED', { max: 300 }],
        ['create', 422, 'FAMILY_HAS_NO_UNITS', undefined],
        ['list', 422, 'FAMILY_HAS_NO_UNITS', undefined],
        ['setUnitNoun', 422, 'FAMILY_HAS_NO_UNITS', undefined],
        ['reorder', 422, 'FAMILY_HAS_NO_UNITS', undefined],
        ['create', 422, 'UNIT_CURRENCY_MISMATCH', { currency: 'ARS' }]
    ] as const)('%s: %i %s %j', async (name, status, code, details) => {
        const spy = spies[name];
        spy.mockResolvedValue({
            error: new ServiceError(code as never, 'refused', details, code)
        } as never);
        const route = ROUTES.find((candidate) => candidate.spy === spy);
        if (!route) throw new Error(`No route for ${name}`);

        const response = await request(
            route.method,
            route.path,
            'body' in route ? route.body : undefined
        );

        expect(response.status).toBe(status);
        const { error } = await response.json();
        expect(error).toMatchObject({ code, reason: code });
        expect(error.details).toEqual(details);
    });
});

describe('the neighbours', () => {
    it('GET /:id and PATCH /:id of a common listing do not reach the units', async () => {
        const refused = { error: new ServiceError('NOT_FOUND' as never, 'from the listing') };
        const getById = vi
            .spyOn(AccommodationService.prototype, 'getById')
            .mockResolvedValue(refused as never);
        const update = vi
            .spyOn(AccommodationService.prototype, 'update')
            .mockResolvedValue(refused as never);

        await request('GET', `/${LISTING}`);
        registerEntityFetcher('accommodation', async () => ({
            data: { id: LISTING, ownerId: OWNER }
        }));
        await request('PATCH', `/${LISTING}`, { name: 'Casa del río' });

        expect(getById).toHaveBeenCalled();
        expect(update).toHaveBeenCalled();
        noServiceRan();
    });
});
