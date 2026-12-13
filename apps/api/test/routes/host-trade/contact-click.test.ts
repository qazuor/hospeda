/**
 * Provider contact attempts (HOS-920, delivered by HOS-2187).
 *
 * ```
 * POST /api/v1/protected/host-trades/{id}/contact-click
 * GET  /api/v1/protected/host-trades/mine/contact-stats
 * ```
 *
 * Asserting the HTTP status of the POST proves nothing about whether a tap was
 * recorded (it is always 202); what these tests pin is WHO reaches the service
 * and WITH WHAT, and that the account key is never the user id.
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';

const { mockRecord, mockStats } = vi.hoisted(() => ({
    mockRecord: vi.fn(),
    mockStats: vi.fn()
}));

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        ProviderContactService: vi.fn().mockImplementation(function () {
            return { recordContactClick: mockRecord, getOwnerContactStats: mockStats };
        })
    };
});

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { protectedGetMyContactStatsRoute, protectedRecordProviderContactClickRoute } = await import(
    '../../../src/routes/host-trade/protected/contact-click.js'
);
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

const VIEWER_ID = '11111111-1111-4111-8111-111111111111';
const PROVIDER_ID = '22222222-2222-4222-8222-222222222222';

function buildApp(input: {
    readonly router: Hono<AppBindings>;
    readonly permissions: readonly PermissionEnum[];
}): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((c, next) => {
        c.set('actor', {
            id: VIEWER_ID,
            roles: [RoleEnum.USER],
            permissions: [...input.permissions]
        });
        return next();
    });
    app.route('/', input.router);
    return app;
}

beforeEach(() => {
    vi.clearAllMocks();
    mockRecord.mockResolvedValue({ recorded: true });
});

describe('POST /{id}/contact-click', () => {
    const post = (app: Hono<AppBindings>, id = PROVIDER_ID) =>
        app.request(`/${id}/contact-click`, { method: 'POST' });

    it('answers 202 and hands the service a pseudonymous account key, never the user id', async () => {
        const app = buildApp({
            router: protectedRecordProviderContactClickRoute,
            permissions: [PermissionEnum.HOST_TRADE_VIEW]
        });

        const res = await post(app);

        expect(res.status).toBe(202);
        expect((await res.json()).data).toEqual({ accepted: true });
        expect(mockRecord).toHaveBeenCalledOnce();
        const call = mockRecord.mock.calls[0]?.[0] as {
            providerId: string;
            actorUserId: string;
            accountKey: string;
        };
        expect(call.providerId).toBe(PROVIDER_ID);
        expect(call.actorUserId).toBe(VIEWER_ID);
        expect(call.accountKey).toMatch(/^[0-9a-f]{64}$/);
        expect(call.accountKey).not.toContain(VIEWER_ID);
    });

    it('still answers 202 when the service drops the tap (no existence oracle)', async () => {
        mockRecord.mockResolvedValue({ recorded: false, reason: 'PROVIDER_INACTIVE' });
        const app = buildApp({
            router: protectedRecordProviderContactClickRoute,
            permissions: [PermissionEnum.HOST_TRADE_VIEW]
        });

        const res = await post(app);

        expect(res.status).toBe(202);
        expect((await res.json()).data).toEqual({ accepted: true });
    });

    it('answers 403 and never reaches the service without HOST_TRADE_VIEW', async () => {
        const app = buildApp({
            router: protectedRecordProviderContactClickRoute,
            permissions: []
        });

        const res = await post(app);

        expect(res.status).toBe(403);
        expect(mockRecord).not.toHaveBeenCalled();
    });

    it('answers 400 for a non-uuid id before the service', async () => {
        const app = buildApp({
            router: protectedRecordProviderContactClickRoute,
            permissions: [PermissionEnum.HOST_TRADE_VIEW]
        });

        const res = await post(app, 'not-a-uuid');

        expect(res.status).toBe(400);
        expect(mockRecord).not.toHaveBeenCalled();
    });
});

describe('GET /mine/contact-stats', () => {
    it('returns the total of the caller own listings, bound to the actor id', async () => {
        mockStats.mockResolvedValue({ total: 12, measuredSince: '2026-12-01T10:00:00.000Z' });
        const app = buildApp({ router: protectedGetMyContactStatsRoute, permissions: [] });

        const res = await app.request('/mine/contact-stats');

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({
            total: 12,
            measuredSince: '2026-12-01T10:00:00.000Z'
        });
        expect(mockStats).toHaveBeenCalledWith({ ownerUserId: VIEWER_ID });
    });

    it('answers 404 when the caller owns no provider listing', async () => {
        mockStats.mockResolvedValue(null);
        const app = buildApp({ router: protectedGetMyContactStatsRoute, permissions: [] });

        const res = await app.request('/mine/contact-stats');

        expect(res.status).toBe(404);
    });
});
