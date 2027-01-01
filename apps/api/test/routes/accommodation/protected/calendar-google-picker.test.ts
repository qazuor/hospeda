/**
 * Route tests for the Google calendar picker endpoints (HOS-3112):
 *   GET /:id/calendar-sync/google/calendars
 *   PUT /:id/calendar-sync/google/calendar
 * plus the status route's Google extras (chosen calendar + "no reservations").
 *
 * The selection service is mocked: its behaviour is covered in
 * `test/services/google-calendar/google-calendar-selection.service.test.ts`.
 * These tests pin the HTTP contract (error contract: foreign listing -> 404,
 * never 403; missing connection 404; unknown calendar 400; Google down 503).
 */

import {
    type EntitlementKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: vi.fn(async () => ({
            facts: {
                ownerId: '11111111-1111-4111-8111-111111111111',
                publicationStatus: PublicationStatusEnum.PUBLISHED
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
                    { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                    { key: 'can_sync_external_calendar', value: 1, strategy: 'MAX' }
                ]
            })
        )
    })
}));

const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';

const {
    mockAssertOccupancyManageAccess,
    mockAssertOccupancyReadAccess,
    mockList,
    mockSelect,
    mockDescribe,
    mockFindByAccommodationAndProvider
} = vi.hoisted(() => ({
    mockAssertOccupancyManageAccess: vi.fn(),
    mockAssertOccupancyReadAccess: vi.fn(),
    mockList: vi.fn(),
    mockSelect: vi.fn(),
    mockDescribe: vi.fn(),
    mockFindByAccommodationAndProvider: vi.fn()
}));

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        assertOccupancyManageAccess: mockAssertOccupancyManageAccess,
        assertOccupancyReadAccess: mockAssertOccupancyReadAccess
    };
});

vi.mock('@repo/db', async (importActual) => {
    const actual = await importActual<typeof import('@repo/db')>();
    return {
        ...actual,
        accommodationCalendarSyncModel: {
            findByAccommodationAndProvider: mockFindByAccommodationAndProvider
        }
    };
});

vi.mock('../../../../src/services/google-calendar/google-calendar-selection.service.js', () => ({
    listGoogleCalendars: mockList,
    selectGoogleCalendar: mockSelect,
    describeGoogleConnection: mockDescribe
}));

const { protectedCalendarGoogleCalendarsRoute } = await import(
    '../../../../src/routes/accommodation/protected/calendarGoogleCalendars.js'
);
const { protectedCalendarGoogleSelectCalendarRoute } = await import(
    '../../../../src/routes/accommodation/protected/calendarGoogleSelectCalendar.js'
);
const { protectedCalendarSyncStatusRoute } = await import(
    '../../../../src/routes/accommodation/protected/calendarSyncStatus.js'
);

// ---------------------------------------------------------------------------
// Error handler + app builder (mirrors occupancy.test.ts)
// ---------------------------------------------------------------------------

const SERVICE_ERROR_HTTP_STATUS: Partial<Record<ServiceErrorCode, number>> = {
    [ServiceErrorCode.FORBIDDEN]: 403,
    [ServiceErrorCode.ENTITLEMENT_REQUIRED]: 403,
    [ServiceErrorCode.UNAUTHORIZED]: 401,
    [ServiceErrorCode.NOT_FOUND]: 404,
    [ServiceErrorCode.SERVICE_UNAVAILABLE]: 503,
    [ServiceErrorCode.VALIDATION_ERROR]: 400
};

function attachTestErrorHandler(app: Hono<AppBindings>): void {
    app.onError((error, c) => {
        if (error instanceof ServiceError) {
            const status = SERVICE_ERROR_HTTP_STATUS[error.code] ?? 500;
            return c.json(
                { success: false, error: { code: error.code, message: error.message } },
                status as 400 | 401 | 403 | 404 | 500 | 503
            );
        }
        if (error instanceof HTTPException) {
            return error.getResponse();
        }
        return c.json(
            { success: false, error: { code: 'INTERNAL_ERROR', message: String(error) } },
            500
        );
    });
}

type ActorOptions = { id: string; roles: readonly RoleEnum[]; permissions: PermissionEnum[] };

function buildApp(
    actor: ActorOptions,
    routes: ReturnType<typeof import('../../../../src/utils/create-app.js').createRouter>[],
    options?: { entitlements?: EntitlementKeyEnum[] }
): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    attachTestErrorHandler(app);
    app.use((c, next) => {
        c.set('actor', actor);
        void options;
        return next();
    });
    for (const route of routes) {
        app.route('/', route);
    }
    return app;
}

const ownerActor: ActorOptions = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE]
};

const CALENDARS = [
    { id: 'host@gmail.com', name: 'Host', color: '#9fe1e7', primary: true },
    { id: 'reservas@group.calendar.google.com', name: 'Reservas', color: null, primary: false }
];

beforeEach(() => {
    mockAssertOccupancyManageAccess.mockResolvedValue({ id: ACCOMMODATION_ID, ownerId: OWNER_ID });
    mockAssertOccupancyReadAccess.mockResolvedValue({ id: ACCOMMODATION_ID, ownerId: OWNER_ID });
});

afterEach(() => {
    vi.clearAllMocks();
});

const url = (suffix: string) => `/${ACCOMMODATION_ID}/calendar-sync/${suffix}`;
const put = (app: Hono<AppBindings>, body: unknown) =>
    app.request(url('google/calendar'), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

describe('GET /:id/calendar-sync/google/calendars', () => {
    it('returns the calendars and the selected one', async () => {
        mockList.mockResolvedValue({
            status: 'ok',
            calendars: CALENDARS,
            selectedCalendarId: 'host@gmail.com',
            storedCalendarMissing: false
        });
        const app = buildApp(ownerActor, [protectedCalendarGoogleCalendarsRoute]);
        const res = await app.request(url('google/calendars'));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.calendars).toHaveLength(2);
        expect(body.data.selectedCalendarId).toBe('host@gmail.com');
        expect(mockList).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null
        });
    });

    it('answers 404 (never 403) for a foreign listing and never reaches Google', async () => {
        mockAssertOccupancyManageAccess.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found')
        );
        const app = buildApp(ownerActor, [protectedCalendarGoogleCalendarsRoute]);
        const res = await app.request(url('google/calendars'));
        expect(res.status).toBe(404);
        expect(mockList).not.toHaveBeenCalled();
    });

    it('answers 404 when there is no active Google connection', async () => {
        mockList.mockResolvedValue({ status: 'not_connected' });
        const app = buildApp(ownerActor, [protectedCalendarGoogleCalendarsRoute]);
        expect((await app.request(url('google/calendars'))).status).toBe(404);
    });

    it('answers 503 SERVICE_UNAVAILABLE when Google fails', async () => {
        mockList.mockResolvedValue({ status: 'upstream_error', message: 'x' });
        const app = buildApp(ownerActor, [protectedCalendarGoogleCalendarsRoute]);
        const res = await app.request(url('google/calendars'));
        expect(res.status).toBe(503);
    });
});

describe('PUT /:id/calendar-sync/google/calendar', () => {
    it('selects the calendar and returns the new selection with the sync result', async () => {
        mockSelect.mockResolvedValue({
            status: 'ok',
            calendarId: 'reservas@group.calendar.google.com',
            calendarName: 'Reservas',
            sync: { status: 'ok', eventsProcessed: 4 }
        });
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        const res = await put(app, { calendarId: 'reservas@group.calendar.google.com' });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.calendarName).toBe('Reservas');
        expect(body.data.sync.status).toBe('ok');
        expect(mockSelect).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            calendarId: 'reservas@group.calendar.google.com'
        });
    });

    it('passes a chosen event scope to the service (HOS-4604)', async () => {
        mockSelect.mockResolvedValue({
            status: 'ok',
            calendarId: 'host@gmail.com',
            calendarName: 'Host',
            sync: { status: 'ok' }
        });
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        const res = await put(app, { calendarId: 'host@gmail.com', eventScope: 'BUSY_ONLY' });
        expect(res.status).toBe(200);
        expect(mockSelect).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            calendarId: 'host@gmail.com',
            eventScope: 'BUSY_ONLY'
        });
    });

    it('answers 400 for an unknown event scope before reaching the service', async () => {
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        const res = await put(app, { calendarId: 'x', eventScope: 'SOME' });
        expect(res.status).toBe(400);
        expect(mockSelect).not.toHaveBeenCalled();
    });

    it('answers 404 for a foreign listing without touching the connection', async () => {
        mockAssertOccupancyManageAccess.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found')
        );
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        const res = await put(app, { calendarId: 'x' });
        expect(res.status).toBe(404);
        expect(mockSelect).not.toHaveBeenCalled();
    });

    it('answers 400 when the calendar is not one of the account calendars', async () => {
        mockSelect.mockResolvedValue({ status: 'invalid_calendar' });
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        expect((await put(app, { calendarId: 'nope' })).status).toBe(400);
    });

    it('answers 400 for an empty calendarId before reaching the service', async () => {
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        expect((await put(app, { calendarId: '' })).status).toBe(400);
        expect(mockSelect).not.toHaveBeenCalled();
    });

    it('answers 404 when there is no active connection', async () => {
        mockSelect.mockResolvedValue({ status: 'not_connected' });
        const app = buildApp(ownerActor, [protectedCalendarGoogleSelectCalendarRoute]);
        expect((await put(app, { calendarId: 'x' })).status).toBe(404);
    });
});

describe('GET /:id/calendar-sync/status (Google extras)', () => {
    it('adds the chosen calendar and the no-reservations flag to an active Google row only', async () => {
        mockFindByAccommodationAndProvider.mockImplementation(
            async ({ provider }: { provider: string }) =>
                provider === 'GOOGLE_CALENDAR'
                    ? {
                          id: 'conn-google',
                          unitId: null,
                          provider,
                          isActive: true,
                          externalCalendarId: 'reservas@group.calendar.google.com',
                          lastSyncAt: new Date('2026-12-16T12:00:00Z'),
                          lastSyncStatus: 'OK',
                          lastErrorMessage: null,
                          externalCalendarName: 'Stored name',
                          eventScope: 'BUSY_ONLY',
                          lastErrorKind: 'terminal'
                      }
                    : provider === 'AIRBNB'
                      ? {
                            provider,
                            isActive: true,
                            externalCalendarId: null,
                            lastSyncAt: null,
                            lastSyncStatus: 'PENDING',
                            lastErrorMessage: null
                        }
                      : null
        );
        mockDescribe.mockResolvedValue({
            externalCalendarId: 'reservas@group.calendar.google.com',
            externalCalendarName: 'Reservas',
            noOccupancyFound: true,
            eventScope: 'BUSY_ONLY',
            requiresReconnect: true
        });
        const app = buildApp(ownerActor, [protectedCalendarSyncStatusRoute]);
        const res = await app.request(url('status'));
        expect(res.status).toBe(200);
        const { data } = await res.json();
        const google = data.connections.find(
            (c: { provider: string }) => c.provider === 'GOOGLE_CALENDAR'
        );
        const airbnb = data.connections.find((c: { provider: string }) => c.provider === 'AIRBNB');
        expect(google).toMatchObject({
            externalCalendarName: 'Reservas',
            noOccupancyFound: true,
            eventScope: 'BUSY_ONLY',
            requiresReconnect: true
        });
        expect(airbnb.noOccupancyFound).toBeUndefined();
        expect(mockDescribe).toHaveBeenCalledTimes(1);
        expect(mockDescribe).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            connectionId: 'conn-google',
            lastSyncStatus: 'OK',
            lastSyncAt: new Date('2026-12-16T12:00:00Z'),
            externalCalendarId: 'reservas@group.calendar.google.com',
            storedCalendarName: 'Stored name',
            eventScope: 'BUSY_ONLY',
            lastErrorKind: 'terminal'
        });
    });
});
