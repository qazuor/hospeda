/**
 * HOS-3217: the public stats snapshot endpoint and the two admin routes over HTTP.
 *
 * Routes run for real (route factory + error handler). `PublicStatsService` is the
 * REAL service wired to stubbed models, so the policy, the fail-closed config and
 * the permission gate are exercised as in production.
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    PRIVATE_CACHE_ENDPOINTS,
    PUBLIC_CACHE_ENDPOINTS
} from '../../src/middlewares/cache.constants';
import { createErrorHandler } from '../../src/middlewares/response';
import { createRouter } from '../../src/utils/create-app';

const { snapshotsMock, settingsModelMock } = vi.hoisted(() => ({
    snapshotsMock: { findLatestByRange: vi.fn(), findLatestRow: vi.fn() },
    settingsModelMock: { findByKey: vi.fn() }
}));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        PublicStatsService: vi.fn().mockImplementation(function (config: unknown) {
            return new actual.PublicStatsService(
                config as ConstructorParameters<typeof actual.PublicStatsService>[0],
                {
                    snapshots: snapshotsMock,
                    settingsModel: settingsModelMock,
                    settingsService: {}
                } as never
            );
        })
    };
});

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const mockActor: {
    id: string;
    roles: string[];
    permissions: string[];
    emailVerified: boolean;
    _isSystemActor: boolean;
} = {
    id: ADMIN_ID,
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [],
    emailVerified: true,
    _isSystemActor: false
};
vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/actor.js')>();
    return { ...actual, getActorFromContext: () => mockActor };
});

const PUBLIC_PATH = '/api/v1/public/stats-snapshot';
const ADMIN_PATH = '/api/v1/admin/public-stats';

async function requestPublic(query = ''): Promise<Response> {
    const { publicStatsSnapshotRoutes } = await import(
        '../../src/routes/public-stats/public/index.js'
    );
    const app = createRouter();
    app.onError(createErrorHandler());
    app.route(PUBLIC_PATH, publicStatsSnapshotRoutes);
    return app.request(`${PUBLIC_PATH}${query}`);
}

async function requestAdmin(path: string, init?: RequestInit): Promise<Response> {
    const { adminPublicStatsRoutes } = await import('../../src/routes/public-stats/admin/index.js');
    const app = createRouter();
    app.onError(createErrorHandler());
    app.route(ADMIN_PATH, adminPublicStatsRoutes);
    return app.request(`${ADMIN_PATH}${path}`, init);
}

async function dataOf(response: Response): Promise<Record<string, unknown>> {
    return ((await response.json()) as { data: Record<string, unknown> }).data;
}

const row = (scope: string) => ({
    snapshotDate: '2026-12-23',
    scope,
    rangeKey: 'last30d',
    rangeFrom: '2026-11-24',
    rangeTo: '2026-12-23',
    trackingMode: 'consent',
    trackingModeSince: null,
    trackingModeHistory: [{ mode: 'consent', since: '2026-12-01T00:00:00.000Z' }],
    generatedAt: new Date('2026-12-24T05:50:00.000Z'),
    metrics: {
        visitors: { value: 1234, points: [] },
        pageviews: { value: 5678, points: [] },
        publishedListings: { value: 12 }
    }
});

const CONFIG = {
    metrics: { visitors: { visible: true, minimum: 0 } },
    hideBelowMinimum: true,
    roundValues: true
};

describe('GET /api/v1/public/stats-snapshot (HOS-3217)', () => {
    beforeEach(() => {
        snapshotsMock.findLatestByRange.mockReset();
        settingsModelMock.findByKey.mockReset();
    });

    it('answers 200 with the empty state and no auth when nothing was ever generated', async () => {
        snapshotsMock.findLatestByRange.mockResolvedValue([]);
        settingsModelMock.findByKey.mockResolvedValue(undefined);

        const response = await requestPublic();

        expect(response.status).toBe(200);
        expect(await dataOf(response)).toEqual({ snapshotDate: null, scopes: {} });
        expect(response.headers.get('Cache-Control')).toBe('public, max-age=30, s-maxage=30');
    });

    it('publishes only the configured metrics, rounded, with no exact value or config in the body', async () => {
        snapshotsMock.findLatestByRange.mockResolvedValue([row('all')]);
        settingsModelMock.findByKey.mockResolvedValue({
            key: 'analytics.publicStats',
            value: CONFIG
        });

        const response = await requestPublic('?range=last30d');
        const data = await dataOf(response);
        const text = JSON.stringify(data);

        expect(response.status).toBe(200);
        expect(data.snapshotDate).toBe('2026-12-23');
        // 1234 rounds to 1200; pageviews and listings are not visible so they never appear.
        expect(text).toContain('1200');
        expect(text).not.toContain('1234');
        expect(text).not.toContain('5678');
        expect(text).not.toContain('publishedListings');
        expect(text).not.toContain('updatedBy');
        expect(text).not.toContain('hideBelowMinimum');
    });

    it('fails closed with no config row: scopes come back empty', async () => {
        snapshotsMock.findLatestByRange.mockResolvedValue([row('all')]);
        settingsModelMock.findByKey.mockResolvedValue(undefined);

        const data = await dataOf(await requestPublic());

        expect(data.scopes).toEqual({});
    });

    it('answers 400 for an unknown range and reads nothing', async () => {
        const response = await requestPublic('?range=lastCentury');

        expect(response.status).toBe(400);
        expect(snapshotsMock.findLatestByRange).not.toHaveBeenCalled();
        expect(response.headers.get('Cache-Control') ?? '').not.toContain('public');
    });

    it('defaults to last30d when no range is given', async () => {
        snapshotsMock.findLatestByRange.mockResolvedValue([]);
        settingsModelMock.findByKey.mockResolvedValue(undefined);

        await requestPublic();

        expect(snapshotsMock.findLatestByRange).toHaveBeenCalledWith({ range: 'last30d' });
    });

    it('answers 500 with the standard body and no public cache header when the DB fails', async () => {
        snapshotsMock.findLatestByRange.mockRejectedValue(new Error('connection refused'));
        settingsModelMock.findByKey.mockResolvedValue(undefined);

        const response = await requestPublic();
        const body = (await response.json()) as { success?: boolean; error?: { code?: string } };

        expect(response.status).toBe(500);
        expect(body.success).toBe(false);
        expect(response.headers.get('Cache-Control') ?? '').not.toContain('public');
    });

    it('is in neither in-process cache list', () => {
        const all: readonly string[] = [...PUBLIC_CACHE_ENDPOINTS, ...PRIVATE_CACHE_ENDPOINTS];
        const covering = all.filter(
            (prefix) => PUBLIC_PATH === prefix || PUBLIC_PATH.startsWith(`${prefix}/`)
        );
        expect(covering).toEqual([]);
    });
});

describe('Admin /public-stats (HOS-3217)', () => {
    beforeEach(() => {
        snapshotsMock.findLatestByRange.mockReset();
        settingsModelMock.findByKey.mockReset();
        mockActor.permissions = [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE
        ];
    });

    it('GET /latest returns the EXACT values', async () => {
        snapshotsMock.findLatestByRange.mockResolvedValue([row('all')]);

        const response = await requestAdmin('/latest?range=last30d');
        const data = await dataOf(response);

        expect(response.status).toBe(200);
        expect(JSON.stringify(data)).toContain('1234');
    });

    it('GET /latest answers 403 to an admin with only the recorder permission', async () => {
        mockActor.permissions = [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE
        ];

        const response = await requestAdmin('/latest');

        expect(response.status).toBe(403);
        expect(snapshotsMock.findLatestByRange).not.toHaveBeenCalled();
    });

    it('POST /preview applies the posted config, not the stored one, and saves nothing', async () => {
        snapshotsMock.findLatestByRange.mockResolvedValue([row('all')]);
        settingsModelMock.findByKey.mockResolvedValue(undefined);

        const response = await requestAdmin('/preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                config: { ...CONFIG, roundValues: false },
                range: 'last30d'
            })
        });
        const text = JSON.stringify(await dataOf(response));

        expect(response.status).toBe(200);
        expect(text).toContain('1234');
        expect(text).not.toContain('5678');
    });

    it('POST /preview answers 403 without the permission', async () => {
        mockActor.permissions = [PermissionEnum.ACCESS_PANEL_ADMIN];

        const response = await requestAdmin('/preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ config: CONFIG, range: 'last30d' })
        });

        expect(response.status).toBe(403);
    });

    it('POST /preview answers 400 for a malformed config', async () => {
        const response = await requestAdmin('/preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ config: { metrics: 'x' }, range: 'last30d' })
        });

        expect(response.status).toBe(400);
    });
});
