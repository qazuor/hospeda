/**
 * HOS-3216: the analytics tracking mode over HTTP.
 *
 * The routes run for real (route factory + error handler). Only the DB model is
 * stubbed: `PlatformSettingsService` is the REAL service wired to a stubbed
 * `PlatformSettingsModel`, so the per-key permission gate and the value schema
 * are exercised as in production.
 *
 * @module test/routes/platform-settings-tracking-mode.test
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    PRIVATE_CACHE_ENDPOINTS,
    PUBLIC_CACHE_ENDPOINTS
} from '../../src/middlewares/cache.constants';
import { createErrorHandler } from '../../src/middlewares/response';
import { createRouter } from '../../src/utils/create-app';

const { modelMock, warnMock } = vi.hoisted(() => ({
    modelMock: { findByKey: vi.fn(), upsertByKey: vi.fn() },
    warnMock: vi.fn()
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        PlatformSettingsService: vi.fn().mockImplementation(function (config: unknown) {
            return new actual.PlatformSettingsService(
                config as ConstructorParameters<typeof actual.PlatformSettingsService>[0],
                modelMock as never
            );
        })
    };
});

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: warnMock, error: vi.fn() }
}));

const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const mockActor: {
    id: string;
    roles: string[];
    permissions: string[];
    emailVerified: boolean;
    _isSystemActor: boolean;
} = {
    id: SUPER_ADMIN_ID,
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [],
    emailVerified: true,
    _isSystemActor: false
};
vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/actor.js')>();
    return { ...actual, getActorFromContext: () => mockActor };
});

const PUBLIC_PATH = '/api/v1/public/tracking-mode';
const ADMIN_PATH = '/api/v1/admin/platform-settings/analytics.trackingMode';

async function requestPublic(): Promise<Response> {
    const { publicTrackingModeRoutes } = await import(
        '../../src/routes/platform-settings/public/tracking-mode.js'
    );
    const app = createRouter();
    app.onError(createErrorHandler());
    app.route(PUBLIC_PATH, publicTrackingModeRoutes);
    return app.request(PUBLIC_PATH);
}

async function requestAdmin(method: 'GET' | 'PATCH', body?: unknown): Promise<Response> {
    const { adminPlatformSettingsRoutes } = await import(
        '../../src/routes/platform-settings/admin/index.js'
    );
    const app = createRouter();
    app.onError(createErrorHandler());
    app.route('/api/v1/admin/platform-settings', adminPlatformSettingsRoutes);
    return app.request(ADMIN_PATH, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
}

/** Unwraps the `{ success, data }` envelope of a 200. */
async function dataOf(response: Response): Promise<unknown> {
    const body = (await response.json()) as { data?: unknown };
    return body.data;
}

const row = (value: unknown) => ({
    key: 'analytics.trackingMode',
    value,
    updatedAt: new Date('2026-12-24T15:00:00Z'),
    updatedBy: SUPER_ADMIN_ID
});

describe('GET /api/v1/public/tracking-mode (HOS-3216)', () => {
    beforeEach(() => {
        modelMock.findByKey.mockReset();
        warnMock.mockReset();
    });

    it('AC-1: answers 200 { mode: consent } with the exact public Cache-Control when never written', async () => {
        modelMock.findByKey.mockResolvedValue(undefined);

        const response = await requestPublic();

        expect(response.status).toBe(200);
        expect(await dataOf(response)).toEqual({ mode: 'consent' });
        expect(response.headers.get('Cache-Control')).toBe('public, max-age=30, s-maxage=30');
    });

    it('answers the stored mode with exactly one key', async () => {
        modelMock.findByKey.mockResolvedValue(row({ mode: 'all' }));

        const response = await requestPublic();
        const data = (await dataOf(response)) as Record<string, unknown>;

        expect(response.status).toBe(200);
        expect(Object.keys(data)).toEqual(['mode']);
        expect(data.mode).toBe('all');
    });

    it('guard: the path is in neither in-process cache list', () => {
        const all: readonly string[] = [...PUBLIC_CACHE_ENDPOINTS, ...PRIVATE_CACHE_ENDPOINTS];
        const covering = all.filter(
            (prefix) => PUBLIC_PATH === prefix || PUBLIC_PATH.startsWith(`${prefix}/`)
        );
        expect(covering).toEqual([]);
    });

    it('AC-2: answers { mode: consent } and logs one warning for an invalid value', async () => {
        modelMock.findByKey.mockResolvedValue(row({ mode: 'everyone' }));

        const response = await requestPublic();

        expect(response.status).toBe(200);
        expect(await dataOf(response)).toEqual({ mode: 'consent' });
        expect(warnMock).toHaveBeenCalledTimes(1);
    });

    it('AC-3: answers 500 with the standard error body and no public cache header', async () => {
        modelMock.findByKey.mockRejectedValue(new Error('connection refused'));

        const response = await requestPublic();
        const body = (await response.json()) as { success?: boolean; error?: { code?: string } };

        expect(response.status).toBe(500);
        expect(body.success).toBe(false);
        expect(body.error?.code).toBe('INTERNAL_ERROR');
        expect(response.headers.get('Cache-Control') ?? '').not.toContain('public');
    });
});

describe('Admin /platform-settings/analytics.trackingMode (HOS-3216)', () => {
    beforeEach(() => {
        modelMock.findByKey.mockReset();
        modelMock.upsertByKey.mockReset();
        mockActor.permissions = [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE
        ];
    });

    it('AC-4: GET answers 403 to an admin holding only the session recording permission', async () => {
        mockActor.permissions = [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE
        ];

        const response = await requestAdmin('GET');

        expect(response.status).toBe(403);
        expect(modelMock.findByKey).not.toHaveBeenCalled();
    });

    it('AC-4: PATCH answers 403 to an admin holding only the session recording permission', async () => {
        mockActor.permissions = [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE
        ];

        const response = await requestAdmin('PATCH', { value: { mode: 'all' } });

        expect(response.status).toBe(403);
        expect(modelMock.upsertByKey).not.toHaveBeenCalled();
    });

    it('AC-5: PATCH stores { mode: all } with updatedBy = the actor id', async () => {
        modelMock.upsertByKey.mockResolvedValue({
            ...row({ mode: 'all' }),
            updatedAt: new Date('2026-12-24T18:00:00.000Z')
        });

        const response = await requestAdmin('PATCH', { value: { mode: 'all' } });

        expect(response.status).toBe(200);
        expect(modelMock.upsertByKey).toHaveBeenCalledWith(
            'analytics.trackingMode',
            { mode: 'all' },
            SUPER_ADMIN_ID,
            undefined
        );
        expect(await dataOf(response)).toEqual({
            key: 'analytics.trackingMode',
            value: { mode: 'all' },
            updatedAt: '2026-12-24T18:00:00.000Z',
            updatedBy: SUPER_ADMIN_ID
        });
    });

    it('PATCH { mode: "everyone" } answers 400 and stores nothing', async () => {
        const response = await requestAdmin('PATCH', { value: { mode: 'everyone' } });

        expect(response.status).toBe(400);
        expect(modelMock.upsertByKey).not.toHaveBeenCalled();
    });
});
