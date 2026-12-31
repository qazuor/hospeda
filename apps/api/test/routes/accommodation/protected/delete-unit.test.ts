/**
 * The two deletions of the owner over HTTP (HOS-4475): the order of the answers, the refusal that
 * asks to confirm, complete. The rules, what they leave in the database and the refresh of the page
 * are in `packages/service-core/test/integration/services/` (`unit-deletion*` and
 * `unit-edit-effects`).
 */
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const UNIT = '55555555-5555-4555-8555-555555555555';
const TOKEN = 'a'.repeat(64);

const state = vi.hoisted(() => ({
    owner: '' as string,
    granted: true
}));
vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        getListingAccessPorts: () => ({
            loadFacts: async () => ({
                facts: {
                    ownerId: state.owner,
                    publicationStatus: 'PUBLISHED',
                    businessLines: ['standard']
                },
                ownerId: state.owner
            }),
            billing: {
                coverage: async () => ({ covered: state.granted, sources: [{ type: 'BASE' }] })
            },
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: state.granted
                        ? [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
                        : []
                })
        })
    };
});
// One class for both entries of the package (see units.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { unitDeletionService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);
const deleteUnit = vi.spyOn(unitDeletionService, 'deleteUnit');
const deleteGroup = vi.spyOn(unitDeletionService, 'deleteGroup');

function request(path: string, as: 'owner' | 'guest' = 'owner') {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        const actor =
            as === 'guest'
                ? createGuestActor()
                : { id: OWNER, roles: [], permissions: [], emailVerified: true };
        ctx.set('actor', actor as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(path, { method: 'DELETE', headers: { 'user-agent': 'vitest' } });
}

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.granted = true;
    deleteUnit.mockResolvedValue({ data: { deleted: true } });
    deleteGroup.mockResolvedValue({ data: { deleted: true } });
});

describe.each([
    { path: `/${LISTING}/units/${UNIT}`, spy: deleteUnit, target: { unitId: UNIT } },
    { path: `/${LISTING}/unit-groups/${GROUP}`, spy: deleteGroup, target: { groupId: GROUP } }
])('DELETE $path', ({ path, spy, target }) => {
    const notCalled = () => {
        expect(deleteUnit).not.toHaveBeenCalled();
        expect(deleteGroup).not.toHaveBeenCalled();
    };

    it('answers { deleted } and nothing else, passing the token on', async () => {
        const response = await request(`${path}?occupancyToken=${TOKEN}`);

        expect(response.status).toBe(200);
        expect(((await response.json()) as { data: unknown }).data).toEqual({ deleted: true });
        expect(spy).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            ...target,
            occupancyToken: TOKEN
        });
    });

    it('works without a token', async () => {
        expect((await request(path)).status).toBe(200);
        expect(spy.mock.calls[0]?.[0].occupancyToken).toBeUndefined();
    });

    it('401 for a guest, 403 without the entitlement, 404 for the listing of another', async () => {
        expect((await request(path, 'guest')).status).toBe(401);
        state.granted = false;
        expect((await request(path)).status).toBe(403);
        state.granted = true;
        state.owner = STRANGER;
        expect((await request(path)).status).toBe(404);
        notCalled();
    });

    it.each([
        '',
        'abc',
        TOKEN.toUpperCase(),
        `${TOKEN}a`
    ])('400 for the malformed token "%s"', async (token) => {
        expect((await request(`${path}?occupancyToken=${token}`)).status).toBe(400);
        notCalled();
    });

    it('400 for an id that is not one', async () => {
        expect((await request(path.replace(/[^/]+$/, 'nope'))).status).toBe(400);
        notCalled();
    });

    it('409 with the ranges, the total and the token, complete', async () => {
        const details = {
            ranges: [
                {
                    unitId: UNIT,
                    name: 'Coral',
                    source: 'AIRBNB',
                    from: '2030-01-10',
                    to: '2030-01-15'
                }
            ],
            total: 21,
            occupancyToken: TOKEN
        };
        const code = 'UNIT_HAS_FUTURE_OCCUPANCY';
        spy.mockResolvedValue({ error: new ServiceError(code as never, 'x', details, code) });

        const response = await request(path);

        expect(response.status).toBe(409);
        const { error } = (await response.json()) as { error: unknown };
        expect(error).toMatchObject({ code, reason: code, details });
    });

    it('409 for the last unit in service, without details', async () => {
        const code = 'LAST_OPERATIVE_UNIT';
        spy.mockResolvedValue({ error: new ServiceError(code as never, 'x', undefined, code) });

        const response = await request(path);

        expect(response.status).toBe(409);
        const { error } = (await response.json()) as { error: Record<string, unknown> };
        expect(error).toMatchObject({ code, reason: code });
        expect(error).not.toHaveProperty('details');
    });
});

describe('keepGroup', () => {
    const path = `/${LISTING}/units/${UNIT}`;

    it.each([
        ['?keepGroup=true', true],
        [`?keepGroup=true&occupancyToken=${TOKEN}`, true],
        ['?keepGroup=false', false],
        ['', undefined]
    ])('passes "%s" on as %s', async (query, keepGroup) => {
        expect((await request(`${path}${query}`)).status).toBe(200);
        expect(deleteUnit.mock.calls[0]?.[0].keepGroup).toBe(keepGroup);
    });

    it('400 for anything that is not a boolean', async () => {
        expect((await request(`${path}?keepGroup=1`)).status).toBe(400);
        expect(deleteUnit).not.toHaveBeenCalled();
    });

    it('409 with its reason for the last unit of the group', async () => {
        const reason = 'LAST_UNIT_OF_GROUP';
        deleteUnit.mockResolvedValue({
            error: new ServiceError('ALREADY_EXISTS' as never, 'x', undefined, reason)
        });

        const response = await request(`${path}?keepGroup=true`);

        expect(response.status).toBe(409);
        const { error } = (await response.json()) as { error: Record<string, unknown> };
        expect(error).toMatchObject({ code: 'ALREADY_EXISTS', reason });
    });
});
