/**
 * @file admin-retry-mounted.test.ts
 * @description HOS-3819 + revision 1 B1: the real mounted admin retry route maps its
 * refusals to HTTP status through the shared error machinery — an inactive connection
 * answers 409 CALENDAR_CONNECTION_INACTIVE (the error code registered for the panel),
 * not 500. The handler-level suite (`admin-retry.test.ts`) intercepts `createAdminRoute`,
 * so it never exercises that mapping; this file mounts the app for it.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks } = vi.hoisted(() => ({
    mocks: {
        findConnection: vi.fn(),
        findAccommodation: vi.fn(),
        syncGoogle: vi.fn(),
        syncIcal: vi.fn()
    }
}));

vi.mock('@repo/db', async () => {
    // The global setup's inventory covers the bindings the app reads at module
    // scope; the calendar lookup and the accommodation row are swapped in.
    const { createDbMock } = await import('../../helpers/mocks/db-mock');
    return {
        ...createDbMock(),
        accommodationCalendarSyncModel: {
            findByAccommodationAndProvider: mocks.findConnection
        },
        accommodationModel: { findById: mocks.findAccommodation }
    };
});
vi.mock('@repo/service-core', async (importOriginal) => {
    // Under vitest the base alias resolves the package to src while
    // `@repo/service-core/types` (what `response-helpers.ts` imports) resolves to
    // its own module instance, so a ServiceError thrown from a route is not the
    // class `handleRouteError` checks with `instanceof` and every mapped code
    // degrades to 500. Re-exporting the `/types` class as the package's makes
    // both sides see one class, exactly like the built dist does.
    const actual = await importOriginal<Record<string, unknown>>();
    const types = await import('@repo/service-core/types');
    return { ...actual, ServiceError: types.ServiceError };
});
vi.mock('../../../src/services/google-calendar/google-calendar-sync.service', () => ({
    syncAccommodationCalendar: mocks.syncGoogle
}));
vi.mock('../../../src/services/ical-calendar/ical-calendar-sync.service', () => ({
    syncAccommodationIcalCalendar: mocks.syncIcal
}));

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';

const RETRY_URL = '/api/v1/admin/accommodation-calendars/00000000-0000-4000-8000-000000000001/sync';

const adminActor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.ACCOMMODATION_UPDATE_ANY
    ]
};

function makeHeaders(
    actor: { id: string; roles: readonly string[]; permissions: string[] },
    extra: Record<string, string> = {}
): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        'x-mock-actor-id': actor.id,
        'x-mock-actor-role': actor.roles.join(','),
        'x-mock-actor-permissions': JSON.stringify(actor.permissions),
        ...extra
    };
}

describe('the mounted admin retry route (B1, HOS-3819)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    beforeEach(() => {
        mocks.findConnection.mockReset();
        // The connection exists and is active, unless a test says otherwise.
        mocks.findConnection.mockResolvedValue({
            isActive: true,
            remoteDeletionPendingAt: null
        });
        mocks.findAccommodation.mockReset();
        mocks.findAccommodation.mockResolvedValue({ id: 'x', deletedAt: null });
        mocks.syncGoogle.mockReset();
        mocks.syncGoogle.mockResolvedValue({ status: 'ok' });
        mocks.syncIcal.mockReset();
    });

    it('an inactive connection answers 409 CALENDAR_CONNECTION_INACTIVE without touching a provider', async () => {
        // Arrange: the row exists but was soft-disconnected.
        mocks.findConnection.mockResolvedValue({
            isActive: false,
            remoteDeletionPendingAt: null
        });

        // Act
        const res = await app.request(RETRY_URL, {
            method: 'POST',
            headers: makeHeaders(adminActor),
            body: JSON.stringify({ provider: 'google' })
        });

        // Assert
        expect(res.status).toBe(409);
        const body = (await res.json()) as { success: boolean; error?: { code?: string } };
        expect(body.success).toBe(false);
        expect(body.error?.code).toBe('CALENDAR_CONNECTION_INACTIVE');
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
        expect(mocks.syncIcal).not.toHaveBeenCalled();
    });

    it('without a session the route answers 401 before anything else runs', async () => {
        // Act: the same request, no mock actor headers at all.
        const res = await app.request(RETRY_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ provider: 'google' })
        });

        // Assert
        expect(res.status).toBe(401);
        expect(mocks.findConnection).not.toHaveBeenCalled();
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
    });

    it('a session without ACCOMMODATION_UPDATE_ANY answers 403', async () => {
        // Arrange: an authenticated admin-flavoured actor whose permission set
        // misses exactly the one the route requires.
        const withoutUpdateAny = {
            id: crypto.randomUUID(),
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCESS_API_ADMIN]
        };

        // Act
        const res = await app.request(RETRY_URL, {
            method: 'POST',
            headers: makeHeaders(withoutUpdateAny),
            body: JSON.stringify({ provider: 'google' })
        });

        // Assert
        expect(res.status).toBe(403);
        expect(mocks.findConnection).not.toHaveBeenCalled();
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
    });

    it('a provider the vocabulary does not know is a 400 from the body schema', async () => {
        // Act
        const res = await app.request(RETRY_URL, {
            method: 'POST',
            headers: makeHeaders(adminActor),
            body: JSON.stringify({ provider: 'outlook' })
        });

        // Assert
        expect(res.status).toBe(400);
        expect(mocks.findConnection).not.toHaveBeenCalled();
    });

    it('a connection that does not exist answers 404', async () => {
        // Arrange
        mocks.findConnection.mockResolvedValue(null);

        // Act
        const res = await app.request(RETRY_URL, {
            method: 'POST',
            headers: makeHeaders(adminActor),
            body: JSON.stringify({ provider: 'google' })
        });

        // Assert
        expect(res.status).toBe(404);
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
    });

    it('a healthy connection syncs and answers 200 with the outcome only', async () => {
        // Arrange
        mocks.syncGoogle.mockResolvedValue({ status: 'ok', eventsProcessed: 2, fullSync: false });

        // Act
        const res = await app.request(RETRY_URL, {
            method: 'POST',
            headers: makeHeaders(adminActor),
            body: JSON.stringify({ provider: 'google' })
        });

        // Assert: a retry answers 200 (I5), not the factory's POST default 201 —
        // the operator pressed a button, nothing was created.
        expect(res.status).toBe(200);
        const body = (await res.json()) as { success: boolean; data?: Record<string, unknown> };
        expect(body.success).toBe(true);
        expect(body.data).toEqual({ status: 'ok' });
        expect(JSON.stringify(body)).not.toContain('calendar.google.com');
    });
});
