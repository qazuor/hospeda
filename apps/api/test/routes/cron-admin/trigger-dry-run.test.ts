/**
 * Regression tests for HOS-410: `?dryRun=false` used to run the manually
 * triggered cron in dry-run because the query schema used `z.coerce.boolean()`
 * (`Boolean('false') === true`).
 */

import { currentTrafficContext, ProviderTrafficGovernor } from '@repo/payments';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

type RouteConfig = {
    path: string;
    requestQuery?: Record<string, z.ZodTypeAny>;
    handler: (ctx: unknown, params?: unknown, body?: unknown, query?: unknown) => Promise<unknown>;
};

const { capturedRoutes, mockJobHandler, mockRecordCronRun } = vi.hoisted(() => ({
    capturedRoutes: new Map<string, unknown>(),
    mockJobHandler: vi.fn(),
    mockRecordCronRun: vi.fn()
}));

vi.mock('../../../src/utils/route-factory', () => ({
    createAdminRoute: vi.fn((config: RouteConfig) => {
        capturedRoutes.set(config.path, config);
        return new Hono();
    })
}));
vi.mock('../../../src/routes/cron-admin/runs', () => ({
    cronRunSummaryRoute: new Hono(),
    getCronRunByIdRoute: new Hono(),
    listCronRunsRoute: new Hono()
}));
vi.mock('../../../src/cron/registry', () => ({
    cronJobs: [],
    getCronJob: vi.fn(() => ({
        name: 'demo',
        enabled: true,
        schedule: '* * * * *',
        description: 'demo',
        handler: mockJobHandler
    }))
}));
vi.mock('../../../src/cron/record-run', () => ({ recordCronRun: mockRecordCronRun }));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    CronRunService: vi.fn()
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

await import('../../../src/routes/cron-admin/index');
const { runWithRequestContext } = await import('../../../src/lib/request-context');

const triggerConfig = capturedRoutes.get('/{jobName}') as RouteConfig;
const querySchema = z.object(triggerConfig.requestQuery ?? {});

/** Runs the request query through the route schema, then the handler, like the factory does. */
const trigger = async (rawQuery: Record<string, string>) => {
    const parsed = querySchema.parse(rawQuery);
    return (await triggerConfig.handler(
        { get: () => undefined },
        { jobName: 'demo' },
        {},
        parsed
    )) as {
        dryRun: boolean;
        details?: Record<string, unknown>;
    };
};

describe('POST /admin/cron/{jobName} dryRun query (HOS-410)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockJobHandler.mockResolvedValue({
            success: true,
            message: 'ok',
            processed: 0,
            errors: 0,
            durationMs: 1
        });
    });

    it('?dryRun=false runs the job for real', async () => {
        const res = await trigger({ dryRun: 'false' });

        expect(res.dryRun).toBe(false);
        expect(mockJobHandler).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
    });

    it('?dryRun=true runs the job in dry-run', async () => {
        const res = await trigger({ dryRun: 'true' });

        expect(res.dryRun).toBe(true);
        expect(mockJobHandler).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
    });

    it('runs manual handlers as background and persists governed traffic details (kills class loss in manual trigger)', async () => {
        mockJobHandler.mockImplementation(async () => {
            expect(currentTrafficContext()?.trafficClass).toBe('background');
            const governor = new ProviderTrafficGovernor({ mode: 'observe' });
            await governor.acquire({ trafficClass: 'background', capability: 'read' });
            governor.observe({ trafficClass: 'background', capability: 'read', status: 200 });
            return {
                success: true,
                message: 'ok',
                processed: 1,
                errors: 0,
                durationMs: 1,
                details: { retained: true }
            };
        });
        const result = await trigger({});
        expect(result.details).toMatchObject({
            retained: true,
            providerTraffic: { requests: 1, status2xx: 1 }
        });
    });

    it('an absent dryRun keeps the historical default (real run)', async () => {
        const res = await trigger({});

        expect(res.dryRun).toBe(false);
    });

    it.each(['', 'yes', '1', 'TRUE'])('rejects the ambiguous value %j instead of guessing', (v) => {
        expect(() => querySchema.parse({ dryRun: v })).toThrow();
    });
});

describe('POST /admin/cron/{jobName} run ids (HOS-1424, TEST:U2:9)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockJobHandler.mockResolvedValue({
            success: true,
            message: 'ok',
            processed: 0,
            errors: 0,
            durationMs: 1
        });
    });

    it('a manual run mints its own run id and run correlation, not the request correlation', async () => {
        // Arrange: two triggers inside requests that carry the SAME correlation.
        const requestCorrelation = crypto.randomUUID();
        const store = {
            requestId: 'r',
            correlationId: requestCorrelation,
            method: 'POST',
            path: '/api/v1/admin/cron/demo'
        };

        // Act
        await runWithRequestContext({ store, fn: async () => void (await trigger({})) });
        await runWithRequestContext({ store, fn: async () => void (await trigger({})) });

        // Assert
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
        const [first, second] = mockJobHandler.mock.calls.map(
            (call) => call[0] as { runId: string; correlationId: string }
        );
        for (const ctx of [first, second]) {
            expect(ctx?.correlationId).toMatch(uuid);
            expect(ctx?.correlationId).not.toBe(requestCorrelation);
            expect(ctx?.runId).toMatch(uuid);
            expect(ctx?.runId).not.toBe(ctx?.correlationId);
        }
        expect(first?.correlationId).not.toBe(second?.correlationId);
        expect(first?.runId).not.toBe(second?.runId);
    });

    it('outside a request scope it mints the run correlation', async () => {
        // Act
        await trigger({});
        await trigger({});

        // Assert
        const [first, second] = mockJobHandler.mock.calls.map(
            (call) => (call[0] as { correlationId: string; runId: string }).correlationId
        );
        expect(first).toMatch(/^[0-9a-f-]{36}$/);
        expect(first).not.toBe(second);
    });
});
