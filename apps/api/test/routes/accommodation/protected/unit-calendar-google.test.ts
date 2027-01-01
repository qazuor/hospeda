/**
 * The owner's routes for the Google Calendar of a unit (HOS-4098):
 *   POST /:id/units/:unitId/calendar-sync/google/connect
 *   GET  /:id/units/:unitId/calendar-sync/google/calendars
 *   PUT  /:id/units/:unitId/calendar-sync/google/calendar
 * the order of the refusals, what the state carries and the address each result of the callback
 * lands on. What they leave in the database, the deletion of the unit before the way back (AC-7.9)
 * and the shared calendar (AC-7.16) are in
 * `test/integration/calendar-sync/unit-calendar-google.test.ts`.
 */
import { PermissionEnum, RoleEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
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
    isLiveUnit: vi.fn(),
    list: vi.fn(),
    select: vi.fn(),
    exchange: vi.fn(),
    connectUnit: vi.fn(),
    save: vi.fn(),
    sync: vi.fn(),
    entitled: { value: true }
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
                sources: [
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
                    'edit_accommodation_info',
                    ...(mocks.entitled.value ? ['can_sync_external_calendar'] : [])
                ].map((key) => ({ key, value: 1, strategy: 'MAX' as const }))
            })
        )
    })
}));
vi.mock('@repo/service-core', async (importActual) => ({
    ...(await importActual<typeof import('@repo/service-core')>()),
    assertOccupancyManageAccess: mocks.manage
}));
vi.mock('../../../../src/services/calendar-export/calendar-export.service', () => ({
    isLiveUnitOfListing: mocks.isLiveUnit
}));
vi.mock('../../../../src/services/google-calendar/google-calendar-selection.service', () => ({
    listGoogleCalendars: mocks.list,
    selectGoogleCalendar: mocks.select,
    resolveReconnectCalendarId: async () => 'primary'
}));
vi.mock('../../../../src/services/google-calendar/google-unit-connection.service', () => ({
    connectGoogleToUnit: mocks.connectUnit
}));
vi.mock('../../../../src/services/google-calendar/google-oauth-client', () => ({
    exchangeAuthorizationCode: mocks.exchange
}));
vi.mock('../../../../src/services/google-calendar/google-calendar-credential.repository', () => ({
    getGoogleCredential: async () => null,
    saveGoogleConnection: mocks.save
}));
vi.mock('../../../../src/services/google-calendar/google-calendar-sync.service', () => ({
    syncAccommodationCalendar: mocks.sync
}));
vi.mock('../../../../src/utils/env', async (importActual) => {
    const actual = await importActual<typeof import('../../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            HOSPEDA_SITE_URL: 'https://web.example.test',
            HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID: 'id',
            HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET: 'secret',
            HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI: 'https://api.example.test/cb'
        }
    };
});

const {
    protectedUnitCalendarConnectGoogleRoute,
    protectedUnitCalendarGoogleCalendarsRoute,
    protectedUnitCalendarGoogleSelectRoute
} = await import('../../../../src/routes/accommodation/protected/units/calendarGoogle.js');
const { protectedCalendarGoogleCallbackRoute } = await import(
    '../../../../src/routes/accommodation/protected/calendarGoogleCallback.js'
);
const { CALENDAR_OAUTH_STATE_COOKIE, generateCalendarOAuthState } = await import(
    '../../../../src/services/google-calendar/calendar-oauth-state.js'
);

const owner = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE],
    emailVerified: true
};
const guest = {
    ...owner,
    id: '00000000-0000-4000-8000-000000000000',
    roles: [RoleEnum.GUEST],
    permissions: []
};
const SCOPE = { accommodationId: ACCOMMODATION_ID, unitId: UNIT_ID };
const TOKENS = { accessToken: 'a', refreshToken: 'r', expiresIn: 3600, tokenType: 'Bearer' };

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown;
    readonly cookie?: string;
}
const googleOf = (unitId: string) => `/${ACCOMMODATION_ID}/units/${unitId}/calendar-sync/google`;
const connectTo = (unitId: string): Call => ({
    method: 'POST',
    path: `${googleOf(unitId)}/connect`,
    body: { returnTo: '/es/panel/' }
});
const calendarsOf = (unitId: string): Call => ({
    method: 'GET',
    path: `${googleOf(unitId)}/calendars`
});
const choiceOf = (unitId: string): Call => ({
    method: 'PUT',
    path: `${googleOf(unitId)}/calendar`,
    body: { calendarId: 'shared' }
});
const ROUTES = [
    ['connect', connectTo],
    ['list', calendarsOf],
    ['choose', choiceOf]
] as const;

function request({ method, path, body, cookie }: Call, actor: typeof owner = owner) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((c, next) => {
        c.set('actor', actor);
        return next();
    });
    for (const route of [
        protectedCalendarGoogleCallbackRoute,
        protectedUnitCalendarConnectGoogleRoute,
        protectedUnitCalendarGoogleCalendarsRoute,
        protectedUnitCalendarGoogleSelectRoute
    ]) {
        app.route('/', route);
    }
    return app.request(path, {
        method,
        headers: {
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...(cookie ? { cookie: `${CALENDAR_OAUTH_STATE_COOKIE}=${cookie}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
}

/** Comes back with a state, granting the permission or not. */
const comeBack = (state: string, answer = 'code=c', actor: typeof owner = guest) =>
    request(
        {
            method: 'GET',
            path: `/calendar-sync/google/callback?${answer}&state=${state}`,
            cookie: state
        },
        actor
    );

const noServiceRan = () => {
    for (const spy of [mocks.list, mocks.select, mocks.exchange, mocks.connectUnit]) {
        expect(spy).not.toHaveBeenCalled();
    }
};

beforeEach(() => {
    vi.resetAllMocks();
    mocks.entitled.value = true;
    mocks.isLiveUnit.mockResolvedValue(true);
    mocks.manage.mockResolvedValue({ id: ACCOMMODATION_ID, ownerId: OWNER_ID, family: 'COMPLEX' });
    mocks.list.mockResolvedValue({
        status: 'ok',
        calendars: [],
        selectedCalendarId: null,
        storedCalendarMissing: false
    });
    mocks.select.mockResolvedValue({
        status: 'ok',
        calendarId: 'shared',
        calendarName: 'Shared',
        sync: { status: 'skipped', reason: 'inactive' }
    });
    mocks.exchange.mockResolvedValue(TOKENS);
    mocks.connectUnit.mockResolvedValue('connected');
    mocks.sync.mockResolvedValue({ status: 'ok' });
});

describe('the refusals', () => {
    it.each(ROUTES)('%s: 401 for a guest, 400 for a unit id that is not one', async (_name, of) => {
        expect((await request(of(UNIT_ID), guest)).status).toBe(401);
        expect((await request(of('not-a-uuid'))).status).toBe(400);
        noServiceRan();
    });

    it.each(ROUTES)('%s: 403 ENTITLEMENT_REQUIRED without the plan', async (_name, of) => {
        mocks.entitled.value = false;

        const response = await request(of(UNIT_ID));

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('ENTITLEMENT_REQUIRED');
        noServiceRan();
    });

    it.each(ROUTES)('%s: 404 for a unit that is not a live one of it', async (_name, of) => {
        mocks.isLiveUnit.mockResolvedValue(false);

        const response = await request(of(UNIT_ID));

        expect(response.status).toBe(404);
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(mocks.isLiveUnit).toHaveBeenCalledExactlyOnceWith(SCOPE);
        noServiceRan();
    });

    it.each([
        ['list', calendarsOf, mocks.list],
        ['choose', choiceOf, mocks.select]
    ] as const)('%s: 404 without a connection and 503 when Google fails', async (_name, of, spy) => {
        spy.mockResolvedValueOnce({ status: 'not_connected' });
        expect((await request(of(UNIT_ID))).status).toBe(404);
        spy.mockResolvedValueOnce({ status: 'upstream_error', message: 'secret detail' });

        const response = await request(of(UNIT_ID));

        expect(response.status).toBe(503);
        expect(await response.text()).not.toContain('secret detail');
    });

    it('choose: 409 with the unit that already uses that calendar', async () => {
        const details = { unitName: 'Coral', listingName: 'El Palmar' };
        mocks.select.mockRejectedValue(
            new ServiceError(ServiceErrorCode.CALENDAR_ALREADY_CONNECTED, 'x', details)
        );

        const response = await request(choiceOf(UNIT_ID));

        expect(response.status).toBe(409);
        expect((await response.json()).error).toMatchObject({
            code: 'CALENDAR_ALREADY_CONNECTED',
            details
        });
    });
});

describe('what each route asks for', () => {
    it('lists and chooses the calendars of that unit', async () => {
        expect((await request(calendarsOf(UNIT_ID))).status).toBe(200);
        expect((await request(choiceOf(UNIT_ID))).status).toBe(200);

        expect(mocks.list).toHaveBeenCalledExactlyOnceWith(SCOPE);
        expect(mocks.select).toHaveBeenCalledExactlyOnceWith({ ...SCOPE, calendarId: 'shared' });
    });

    it('passes on which events block nights, and refuses any other value (HOS-4604)', async () => {
        const choose = (eventScope: string) =>
            request({ ...choiceOf(UNIT_ID), body: { calendarId: 'shared', eventScope } });

        expect((await choose('BUSY_ONLY')).status).toBe(200);
        expect((await choose('SOME')).status).toBe(400);

        expect(mocks.select).toHaveBeenCalledExactlyOnceWith({
            ...SCOPE,
            calendarId: 'shared',
            eventScope: 'BUSY_ONLY'
        });
    });

    it('sends Google only the state, and the callback recovers the unit once', async () => {
        const response = await request(connectTo(UNIT_ID));
        const { authorizeUrl } = (await response.json()).data;
        for (const id of [UNIT_ID, ACCOMMODATION_ID, OWNER_ID]) {
            expect(authorizeUrl).not.toContain(id);
        }
        const state = new URL(authorizeUrl).searchParams.get('state') ?? '';

        const first = await comeBack(state);
        const second = await comeBack(state);

        expect(first.headers.get('location')).toBe(
            `https://web.example.test/es/panel/?calendarSync=connected&accommodationId=${ACCOMMODATION_ID}&unitId=${UNIT_ID}`
        );
        expect(second.status).toBe(400);
        expect(mocks.connectUnit).toHaveBeenCalledExactlyOnceWith({
            ...SCOPE,
            ownerId: OWNER_ID,
            createdById: OWNER_ID,
            tokens: TOKENS
        });
        expect(mocks.sync).toHaveBeenCalledExactlyOnceWith(SCOPE);
        expect(mocks.save).not.toHaveBeenCalled();
    });
});

describe('where the callback lands', () => {
    const stateOfUnit = () =>
        generateCalendarOAuthState({
            accommodationId: ACCOMMODATION_ID,
            userId: OWNER_ID,
            unit: { unitId: UNIT_ID, ownerId: OWNER_ID }
        });
    const landing = (result: string) =>
        `https://web.example.test/?calendarSync=${result}&accommodationId=${ACCOMMODATION_ID}&unitId=${UNIT_ID}`;

    it.each([
        'choose-calendar',
        'unit-gone',
        'duplicate',
        'error'
    ])('%s: says only that, and syncs nothing', async (result) => {
        mocks.connectUnit.mockResolvedValue(result);

        const response = await comeBack(stateOfUnit());

        expect(response.headers.get('location')).toBe(landing(result));
        expect(mocks.sync).not.toHaveBeenCalled();
    });

    it('a denied permission and a failed exchange land on the unit too', async () => {
        const denied = await comeBack(stateOfUnit(), 'error=access_denied');
        mocks.exchange.mockRejectedValue(new Error('no'));
        const failed = await comeBack(stateOfUnit());

        expect(denied.headers.get('location')).toBe(landing('error'));
        expect(failed.headers.get('location')).toBe(landing('error'));
        expect(mocks.connectUnit).not.toHaveBeenCalled();
    });

    it('accepts the session of who asked and refuses any other', async () => {
        const stranger = { ...owner, id: '22222222-2222-4222-8222-222222222222' };

        const own = await comeBack(stateOfUnit(), 'code=c', owner);
        const foreign = await comeBack(stateOfUnit(), 'code=c', stranger);

        expect(own.headers.get('location')).toBe(landing('connected'));
        expect(foreign.headers.get('location')).toBe(landing('error'));
        expect(mocks.exchange).toHaveBeenCalledTimes(1);
    });

    it('a common listing lands on the same address as before, without a unit', async () => {
        const state = () =>
            generateCalendarOAuthState({
                accommodationId: ACCOMMODATION_ID,
                userId: OWNER_ID,
                returnTo: '/es/editar/'
            });
        const common = (result: string) =>
            `https://web.example.test/es/editar/?calendarSync=${result}&accommodationId=${ACCOMMODATION_ID}`;

        const connected = await comeBack(state());
        const denied = await comeBack(state(), 'error=access_denied');

        expect(connected.headers.get('location')).toBe(common('connected'));
        expect(denied.headers.get('location')).toBe(common('error'));
        expect(mocks.connectUnit).not.toHaveBeenCalled();
        expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ unitId: null, externalCalendarId: 'primary' })
        );
        expect(mocks.sync).toHaveBeenCalledExactlyOnceWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null
        });
    });
});
