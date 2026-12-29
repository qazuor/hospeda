/**
 * The owner's routes for the external calendars of the units (HOS-4088):
 *   GET    /:id/units/calendar-sync/status
 *   POST   /:id/units/:unitId/calendar-sync/connect-ical
 *   POST   /:id/units/:unitId/calendar-sync
 *   DELETE /:id/units/:unitId/calendar-sync/:provider
 * the order of the refusals, who needs the plan and what each one asks for. What they leave in
 * the database is in `test/integration/calendar-sync/unit-calendar-sync.test.ts`.
 */
import { OccupancySourceEnum, PermissionEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../../src/middlewares/response';
import type { AppBindings } from '../../../../src/types';

const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const UNIT_ID = '55555555-5555-4555-8555-555555555555';

const mocks = vi.hoisted(() => ({
    manage: vi.fn(),
    read: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
    sync: vi.fn(),
    findUnits: vi.fn(),
    isLiveUnit: vi.fn(),
    entitled: { value: true },
    hasCoverage: { value: true }
}));

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: vi.fn(async () => ({
            facts: {
                ownerId: '11111111-1111-4111-8111-111111111111',
                publicationStatus: 'PUBLISHED'
            },
            ownerId: '11111111-1111-4111-8111-111111111111'
        })),
        billing: {
            coverage: vi.fn(async () => ({
                covered: false,
                sources: mocks.hasCoverage.value
                    ? [
                          {
                              type: 'BASE',
                              reference: { kind: 'PLAN_VERSION', planVersionId: 'base' },
                              scope: 'VERTICAL',
                              target: null,
                              since: new Date('2025-01-01'),
                              until: 'NEVER_EXPIRES',
                              charged: null,
                              floor: null
                          }
                      ]
                    : []
            }))
        },
        effectiveSet: vi.fn(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                    ...(mocks.entitled.value
                        ? [
                              {
                                  key: 'can_sync_external_calendar',
                                  value: 1,
                                  strategy: 'MAX' as const
                              }
                          ]
                        : [])
                ]
            })
        )
    })
}));

vi.mock('@repo/service-core', async (importActual) => ({
    ...(await importActual<typeof import('@repo/service-core')>()),
    assertOccupancyManageAccess: mocks.manage,
    assertOccupancyReadAccess: mocks.read,
    disconnectCalendarConnection: mocks.disconnect
}));

vi.mock('@repo/db', async (importActual) => ({
    ...(await importActual<typeof import('@repo/db')>()),
    getDb: () => ({}),
    findUnitCalendarConnections: mocks.findUnits
}));

vi.mock('../../../../src/services/calendar-export/calendar-export.service', () => ({
    isLiveUnitOfListing: mocks.isLiveUnit
}));

vi.mock('../../../../src/services/calendar-sync/date-range', async (importActual) => ({
    ...(await importActual<object>()),
    getTodayInMarketTimezone: () => '2027-03-09'
}));

vi.mock('../../../../src/routes/accommodation/protected/calendarSync.shared', async (actual) => ({
    ...(await actual<object>()),
    connectIcalFeed: mocks.connect,
    syncCalendar: mocks.sync
}));

const { protectedUnitCalendarConnectIcalRoute } = await import(
    '../../../../src/routes/accommodation/protected/units/calendarConnectIcal.js'
);
const {
    protectedUnitCalendarDisconnectRoute,
    protectedUnitCalendarSyncRoute,
    protectedUnitCalendarSyncStatusRoute
} = await import('../../../../src/routes/accommodation/protected/units/calendarSync.js');

const owner = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE],
    emailVerified: true
};
const guest = { ...owner, roles: [RoleEnum.GUEST], permissions: [] };
const SCOPE = { accommodationId: ACCOMMODATION_ID, unitId: UNIT_ID };
const FEED = { provider: 'airbnb', feedUrl: 'https://calendars.example.test/1.ics?s=x' };

const ofUnit = (unitId: string) => `/${ACCOMMODATION_ID}/units/${unitId}/calendar-sync`;
const connectTo = (unitId: string) =>
    ({ method: 'POST', path: `${ofUnit(unitId)}/connect-ical`, body: FEED }) as const;
const syncOf = (unitId: string) =>
    ({ method: 'POST', path: ofUnit(unitId), body: { provider: 'booking' } }) as const;
const disconnectOf = (unitId: string, query = '') =>
    ({ method: 'DELETE', path: `${ofUnit(unitId)}/airbnb${query}` }) as const;
const STATUS = {
    method: 'GET',
    path: `/${ACCOMMODATION_ID}/units/calendar-sync/status`
} as const;

function request(
    { method, path, body }: { method: string; path: string; body?: unknown },
    actor: typeof owner = owner
) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((c, next) => {
        c.set('actor', actor);
        return next();
    });
    for (const route of [
        protectedUnitCalendarSyncStatusRoute,
        protectedUnitCalendarConnectIcalRoute,
        protectedUnitCalendarSyncRoute,
        protectedUnitCalendarDisconnectRoute
    ]) {
        app.route('/', route);
    }
    return app.request(path, {
        method,
        ...(body
            ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
            : {})
    });
}

const noServiceRan = () => {
    for (const spy of [mocks.connect, mocks.sync, mocks.disconnect, mocks.findUnits]) {
        expect(spy).not.toHaveBeenCalled();
    }
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.entitled.value = true;
    mocks.hasCoverage.value = true;
    mocks.isLiveUnit.mockResolvedValue(true);
    const listing = { id: ACCOMMODATION_ID, ownerId: OWNER_ID, family: 'COMPLEX' };
    mocks.manage.mockResolvedValue(listing);
    mocks.read.mockResolvedValue(listing);
    mocks.connect.mockResolvedValue({ connected: true, status: null });
    mocks.sync.mockResolvedValue({ status: 'ok', removed: 0, inserted: 1 });
    mocks.disconnect.mockResolvedValue({ disconnected: true, revocation: 'not-revocable' });
    mocks.findUnits.mockResolvedValue([]);
});

describe('the refusals', () => {
    it.each([
        ['connect', connectTo],
        ['sync', syncOf],
        ['disconnect', disconnectOf]
    ])('%s: 401 for a guest, 400 for a unit id that is not one', async (_name, of) => {
        expect((await request(of(UNIT_ID), guest)).status).toBe(401);
        expect((await request(of('not-a-uuid'))).status).toBe(400);
        expect(mocks.isLiveUnit).not.toHaveBeenCalled();
        noServiceRan();
    });

    it.each([
        ['connect', connectTo],
        ['sync', syncOf]
    ])('%s: 403 ENTITLEMENT_REQUIRED without the plan (AC-7.13)', async (_name, of) => {
        mocks.entitled.value = false;

        const response = await request(of(UNIT_ID));

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('ENTITLEMENT_REQUIRED');
        noServiceRan();
    });

    it.each([
        ['connect', connectTo],
        ['sync', syncOf]
    ])('%s: 404 for a unit that is deleted or of another listing', async (_name, of) => {
        mocks.isLiveUnit.mockResolvedValue(false);

        expect((await request(of(UNIT_ID))).status).toBe(404);
        expect(mocks.isLiveUnit).toHaveBeenCalledExactlyOnceWith(SCOPE);
        noServiceRan();
    });

    it('the state is not for a guest', async () => {
        expect((await request(STATUS, guest)).status).toBe(401);
        noServiceRan();
    });
});

describe('what each route asks for', () => {
    it('connects and syncs that unit (AC-7.1)', async () => {
        expect((await request(connectTo(UNIT_ID))).status).toBe(201);
        expect((await request(syncOf(UNIT_ID))).status).toBe(201);

        expect(mocks.connect).toHaveBeenCalledExactlyOnceWith({
            scope: SCOPE,
            body: FEED,
            createdById: OWNER_ID
        });
        expect(mocks.sync).toHaveBeenCalledExactlyOnceWith({ scope: SCOPE, provider: 'booking' });
    });

    it.each([
        ['', undefined],
        ['?purgeFuture=false', undefined],
        ['?purgeFuture=true', '2027-03-09']
    ])('disconnecting with "%s" purges from %s, also without the plan (AC-7.6)', async (query, from) => {
        mocks.entitled.value = false;

        const response = await request(disconnectOf(UNIT_ID, query));

        expect((await response.json()).data).toEqual({ disconnected: true });
        expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                ...SCOPE,
                provider: OccupancySourceEnum.AIRBNB,
                purgeFutureFrom: from
            })
        );
    });

    it('refuses an answer about the dates that is neither true nor false', async () => {
        expect((await request(disconnectOf(UNIT_ID, '?purgeFuture=yes'))).status).toBe(400);
        noServiceRan();
    });

    it('answers the state without a plan and only with the fields of the contract', async () => {
        mocks.entitled.value = false;
        mocks.hasCoverage.value = false;
        const health = { lastSyncAt: null, lastSyncStatus: 'PENDING', lastErrorMessage: null };
        mocks.findUnits.mockResolvedValue([
            {
                unitId: UNIT_ID,
                connections: [{ ...health, provider: 'AIRBNB', isActive: false }]
            }
        ]);

        const response = await request(STATUS);

        expect((await response.json()).data).toEqual({
            units: [
                {
                    unitId: UNIT_ID,
                    connections: [{ ...health, provider: 'AIRBNB', connected: false }]
                }
            ]
        });
    });
});
