/**
 * `POST /:id/units/occupancy/batch` (HOS-4083): the order of the refusals, the caps, the plan without
 * a calendar and what a 409 says. What it leaves in the database is in
 * `packages/service-core/test/integration/services/unit-occupancy-batch.integration.test.ts`.
 */
import { PermissionEnum } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const UNIT = '55555555-5555-4555-8555-555555555555';
const PATH = `/${LISTING}/units/occupancy/batch`;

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

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { unitOccupancyService, unitService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);

const good = { unitIds: [UNIT], from: '2027-01-10', to: '2027-01-12', action: 'block' };
const bad = { ...good, to: '2027-01-10' };
const row = {
    id: '66666666-6666-4666-8666-666666666666',
    accommodationId: LISTING,
    unitId: UNIT,
    date: '2027-01-10',
    isBlocked: true,
    source: 'MANUAL',
    externalEventId: null,
    eventTitle: null,
    note: null,
    createdById: OWNER,
    createdAt: new Date('2026-12-27T00:00:00Z'),
    updatedAt: new Date('2026-12-27T00:00:00Z')
};

type ActorKind = 'owner' | 'guest' | 'unverified' | 'no-permission';
function send(body: unknown, as: ActorKind = 'owner', path = PATH) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        const actor =
            as === 'guest'
                ? createGuestActor()
                : {
                      id: OWNER,
                      roles: [],
                      permissions:
                          as === 'no-permission'
                              ? []
                              : [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE],
                      emailVerified: as !== 'unverified'
                  };
        ctx.set('actor', actor as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify(body)
    });
}

const applyBatch = vi.spyOn(unitOccupancyService, 'applyBatch');
const patchUnit = vi.spyOn(unitService, 'patch');

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    // Published: a draft may be edited before the trial, without any plan.
    state.status = 'PUBLISHED';
    state.entries = [
        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
        { key: 'can_use_calendar', value: 1, strategy: 'MAX' }
    ];
    applyBatch.mockResolvedValue({ data: { occupancy: [row] as never } });
});

describe('POST /:id/units/occupancy/batch', () => {
    it('answers the rows, and is not taken for the route of one unit', async () => {
        const response = await send({ ...good, note: 'Familia' });

        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(data.occupancy).toEqual([
            {
                ...row,
                createdAt: row.createdAt.toISOString(),
                updatedAt: row.updatedAt.toISOString()
            }
        ]);
        expect(applyBatch).toHaveBeenCalledExactlyOnceWith({
            ...good,
            note: 'Familia',
            accommodationId: LISTING,
            actor: expect.objectContaining({ id: OWNER })
        });
        expect(patchUnit).not.toHaveBeenCalled();
    });

    it('refuses in order: 401, 403, 400, 404 and then the plan', async () => {
        state.owner = STRANGER;
        state.entries = [];
        const statuses = [
            (await send(bad, 'guest')).status,
            (await send(bad, 'unverified')).status,
            (await send(bad, 'no-permission')).status,
            (await send(bad)).status,
            (await send(good)).status
        ];
        state.owner = OWNER;
        statuses.push((await send(good)).status);

        expect(statuses).toEqual([401, 403, 403, 400, 404, 403]);
        expect(applyBatch).not.toHaveBeenCalled();
    });

    it('a listing of somebody else answers the same as one that does not exist', async () => {
        const answers = [];
        for (const owner of [STRANGER, null]) {
            state.owner = owner;
            const response = await send(good);
            expect(response.status).toBe(404);
            answers.push((await response.json()).error);
        }
        expect(answers[0]).toEqual(answers[1]);
    });

    it('answers 403 when the plan edits the listing but has no calendar', async () => {
        state.entries = [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }];

        expect((await send(good)).status).toBe(403);
        expect(applyBatch).not.toHaveBeenCalled();
    });

    const units = (count: number) =>
        Array.from({ length: count }, (_, n) => UNIT.slice(0, -3) + String(n).padStart(3, '0'));
    it.each([
        ['check-out on the check-in day (AC-6.7)', bad],
        ['check-out before the check-in (AC-6.7)', { ...good, to: '2027-01-09' }],
        ['301 units', { ...good, unitIds: units(301) }],
        ['367 nights', { ...good, from: '2028-01-01', to: '2029-01-02' }],
        ['20,100 rows', { ...good, unitIds: units(300), from: '2027-01-01', to: '2027-03-09' }],
        ['a repeated unit', { ...good, unitIds: [UNIT, UNIT] }],
        ['a note of 501', { ...good, note: 'x'.repeat(501) }]
    ])('answers 400 to %s', async (_case, body) => {
        expect((await send(body)).status).toBe(400);
        expect(applyBatch).not.toHaveBeenCalled();
    });

    it('a check-out that is not after the check-in says so with its own key (AC-6.7)', async () => {
        const text = await (await send(bad)).text();

        expect(text).toContain('accommodationUnitOccupancy.range.checkOutAfterCheckIn');
    });

    it('answers 409 with the units and their nights (AC-6.6)', async () => {
        const details = { units: [{ unitId: UNIT, name: 'Coral', dates: ['2027-01-10'] }] };
        applyBatch.mockResolvedValue({
            error: new ServiceError(
                'UNIT_DATES_TAKEN' as never,
                'taken',
                details,
                'UNIT_DATES_TAKEN'
            )
        } as never);

        const response = await send(good);

        expect(response.status).toBe(409);
        const { error } = await response.json();
        expect(error).toMatchObject({ code: 'UNIT_DATES_TAKEN', reason: 'UNIT_DATES_TAKEN' });
        expect(error.details).toEqual(details);
    });
});
