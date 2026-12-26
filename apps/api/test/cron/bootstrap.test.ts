/**
 * Cron Bootstrap Tests
 *
 * Verifies that the scheduler captures soft failures (result.success === false)
 * in Sentry and that thrown errors still follow the existing capture path.
 *
 * @module test/cron/bootstrap
 */

import { currentTrafficContext, ProviderTrafficGovernor } from '@repo/payments';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';

// ---------------------------------------------------------------------------
// Hoisted mock variables — must be declared before any vi.mock factory
// ---------------------------------------------------------------------------

const {
    mockCaptureException,
    mockSchedule,
    mockGetEnabledCronJobs,
    mockRecordCronRun,
    mockPingHealthchecks,
    mockEnv
} = vi.hoisted(() => ({
    mockCaptureException: vi.fn(),
    mockSchedule: vi.fn(),
    mockGetEnabledCronJobs: vi.fn(),
    mockRecordCronRun: vi.fn(),
    mockPingHealthchecks: vi.fn(),
    mockEnv: { HOSPEDA_CRON_ADAPTER: 'node-cron' as string }
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('@sentry/node', () => ({
    captureException: mockCaptureException
}));

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('../../src/utils/env', () => ({
    get env() {
        return mockEnv;
    }
}));

vi.mock('../../src/cron/registry', () => ({
    getEnabledCronJobs: mockGetEnabledCronJobs
}));

vi.mock('../../src/cron/record-run', () => ({
    recordCronRun: mockRecordCronRun
}));

vi.mock('../../src/utils/healthchecks-ping', () => ({
    HEALTHCHECKS_MONITORED_JOBS: [
        'billing-reconciliation-sweep',
        'listing-coverage-reconciler',
        'listing-remote-deletion-retry'
    ],
    pingHealthchecks: mockPingHealthchecks
}));

// node-cron is a dynamic import — mock the whole module
vi.mock('node-cron', () => ({
    default: { schedule: mockSchedule },
    schedule: mockSchedule
}));

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

import type { CronJobContext, CronJobDefinition, CronJobResult } from '../../src/cron/types';

describe('startup with the live cron inventory', () => {
    it('does not register or schedule the retired social dispatch job', async () => {
        const { cronJobs, getEnabledCronJobs } =
            await vi.importActual<typeof import('../../src/cron/registry')>(
                '../../src/cron/registry'
            );
        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        const retiredJob = 'social-publish-dispatch';
        mockSchedule.mockClear();
        mockGetEnabledCronJobs.mockReturnValue(getEnabledCronJobs());

        await startCronScheduler();

        expect(mockSchedule).toHaveBeenCalled();
        expect(cronJobs.map(({ name }) => name)).not.toContain(retiredJob);
        expect(CRON_SCHEDULES.map(({ name }) => name)).not.toContain(retiredJob);
    });
});

/** HOS-1424: every schedule is registered on the Buenos Aires wall clock, never via TZ. */
const BA_TIMEZONE = {
    timezone: 'America/Argentina/Buenos_Aires',
    noOverlap: true
};

function makeJob(name: string, handler: () => Promise<CronJobResult>): CronJobDefinition {
    return {
        name,
        description: `${name} job`,
        schedule: '* * * * *',
        handler: (_ctx) => handler(),
        enabled: true
    };
}

function makeSuccessResult(): CronJobResult {
    return { success: true, message: 'ok', processed: 5, errors: 0, durationMs: 100 };
}

function makeSoftFailResult(errors = 3): CronJobResult {
    return {
        success: false,
        message: 'partial failure',
        processed: 2,
        errors,
        durationMs: 200
    };
}

/**
 * Capture the tick callback registered via nodeCron.schedule and invoke it.
 * node-cron.schedule is called with (schedule, callback) — we grab callback
 * at position 1 of the first call.
 */
async function fireTick(): Promise<void> {
    const tickCb = mockSchedule.mock.calls[0]?.[1] as (() => Promise<void>) | undefined;
    if (!tickCb) {
        throw new Error('No tick callback was registered by node-cron.schedule');
    }
    await tickCb();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('startCronScheduler — soft-failure Sentry capture', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Re-set defaults that clearAllMocks would wipe
        mockEnv.HOSPEDA_CRON_ADAPTER = 'node-cron';
        mockRecordCronRun.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('HOS-1512: never schedules an enabled job whose definition says scheduled: false', async () => {
        const held = {
            ...makeJob('provider-watch-battery', () => Promise.resolve(makeSuccessResult())),
            scheduled: false
        };
        const live = makeJob('other-job', () => Promise.resolve(makeSuccessResult()));
        mockGetEnabledCronJobs.mockReturnValue([held, live]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();

        expect(mockSchedule).toHaveBeenCalledTimes(1);
    });

    it('captures to Sentry when result.success === false', async () => {
        const job = makeJob('dunning', () => Promise.resolve(makeSoftFailResult(3)));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockCaptureException).toHaveBeenCalledOnce();
        const [capturedErr, capturedOpts] = mockCaptureException.mock.calls[0] as [
            unknown,
            Record<string, unknown>
        ];
        expect(capturedErr).toBeInstanceOf(Error);
        expect((capturedErr as Error).message).toMatch(/dunning/i);
        expect(capturedOpts).toMatchObject({
            level: 'warning',
            tags: expect.objectContaining({
                module: 'cron',
                job_name: 'dunning'
            })
        });
    });

    it('HOS-1885 F1: a job named dunning gets no dedicated event_type (the branch is gone)', async () => {
        const job = makeJob('dunning', () => Promise.resolve(makeSoftFailResult(1)));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        const [, capturedOpts] = mockCaptureException.mock.calls[0] as [
            unknown,
            { tags: Record<string, string> }
        ];
        expect(capturedOpts.tags.event_type).toBe('cron_soft_failure');
    });

    it('includes errors count in the capture context', async () => {
        const job = makeJob('exchange-rate', () => Promise.resolve(makeSoftFailResult(7)));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        const [, capturedOpts] = mockCaptureException.mock.calls[0] as [
            unknown,
            Record<string, unknown>
        ];
        const contexts = capturedOpts.contexts as Record<string, Record<string, unknown>>;
        expect(contexts?.cron?.errors).toBe(7);
    });

    it('does NOT capture to Sentry when result.success === true', async () => {
        const job = makeJob('dunning', () => Promise.resolve(makeSuccessResult()));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockCaptureException).not.toHaveBeenCalled();
    });

    it('uses the thrown-error capture path (not soft-failure) when the handler throws', async () => {
        const boom = new Error('db exploded');
        const job = makeJob('dunning', () => Promise.reject(boom));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        // Exactly one capture — from the catch block, NOT from soft-failure
        expect(mockCaptureException).toHaveBeenCalledOnce();
        const [capturedErr, capturedOpts] = mockCaptureException.mock.calls[0] as [
            unknown,
            Record<string, unknown>
        ];
        // The thrown-error path uses level: 'error', not 'warning'
        expect((capturedErr as Error).message).toBe('db exploded');
        expect(capturedOpts).toMatchObject({ level: 'error' });
    });
});

describe('scheduled cron traffic context', () => {
    it('runs a scheduled handler as background and attaches its provider counters (kills tick class loss)', async () => {
        const job = makeJob('mp-background', async () => {
            expect(currentTrafficContext()?.trafficClass).toBe('background');
            const governor = new ProviderTrafficGovernor({ mode: 'observe' });
            await governor.acquire({ trafficClass: 'background', capability: 'read' });
            governor.observe({ trafficClass: 'background', capability: 'read', status: 200 });
            governor.stop();
            return { ...makeSuccessResult(), details: { retained: true } };
        });
        const { runCronJob } = await import('../../src/cron/run-cron-job');
        const decision = await runCronJob({ job, executionMode: 'scheduled', dryRun: false });
        if (!decision.started) throw new Error('expected the job to start');
        const result = await decision.completion;
        expect(result.details).toMatchObject({
            retained: true,
            providerTraffic: { requests: 1, status2xx: 1 }
        });
    });
});

describe('startCronScheduler — resolveSchedule (HOS-64 T-013)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockEnv.HOSPEDA_CRON_ADAPTER = 'node-cron';
        mockRecordCronRun.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('registers with the static schedule when resolveSchedule is absent', async () => {
        const job = makeJob('dunning', () => Promise.resolve(makeSuccessResult()));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();

        expect(mockSchedule).toHaveBeenCalledWith('* * * * *', expect.any(Function), BA_TIMEZONE);
    });

    it('registers with the resolveSchedule output when present', async () => {
        const job: CronJobDefinition = {
            ...makeJob('newsletter-schedule-tick', () => Promise.resolve(makeSuccessResult())),
            resolveSchedule: vi.fn().mockResolvedValue('*/10 * * * *')
        };
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();

        expect(mockSchedule).toHaveBeenCalledWith(
            '*/10 * * * *',
            expect.any(Function),
            BA_TIMEZONE
        );
    });

    it('falls back to the static schedule when resolveSchedule throws', async () => {
        const job: CronJobDefinition = {
            ...makeJob('newsletter-schedule-tick', () => Promise.resolve(makeSuccessResult())),
            resolveSchedule: vi.fn().mockRejectedValue(new Error('settings read failed'))
        };
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();

        expect(mockSchedule).toHaveBeenCalledWith('* * * * *', expect.any(Function), BA_TIMEZONE);
    });
});

describe('startCronScheduler — market time zone and run ids (HOS-1424)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockEnv.HOSPEDA_CRON_ADAPTER = 'node-cron';
        mockRecordCronRun.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('TEST:U2:6 registers every job with the Buenos Aires timezone option', async () => {
        // Arrange
        const jobs = [
            {
                ...makeJob('daily', () => Promise.resolve(makeSuccessResult())),
                schedule: '0 8 * * *'
            },
            makeJob('minutely', () => Promise.resolve(makeSuccessResult()))
        ];
        mockGetEnabledCronJobs.mockReturnValue(jobs);

        // Act
        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();

        // Assert
        expect(mockSchedule).toHaveBeenCalledTimes(2);
        for (const call of mockSchedule.mock.calls) {
            expect(call[2]).toEqual(BA_TIMEZONE);
        }
    });

    it('TEST:U2:9 every tick hands the job a fresh run id and run correlation', async () => {
        // Arrange
        const seen: CronJobContext[] = [];
        const job: CronJobDefinition = {
            ...makeJob('dunning', () => Promise.resolve(makeSuccessResult())),
            handler: async (ctx) => {
                seen.push(ctx);
                return makeSuccessResult();
            }
        };
        mockGetEnabledCronJobs.mockReturnValue([job]);
        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();

        // Act: two ticks of the same job
        await fireTick();
        await fireTick();

        // Assert
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
        expect(seen).toHaveLength(2);
        for (const ctx of seen) {
            expect(ctx.runId).toMatch(uuid);
            expect(ctx.correlationId).toMatch(uuid);
            expect(ctx.runId).not.toBe(ctx.correlationId);
        }
        expect(seen[0]?.runId).not.toBe(seen[1]?.runId);
        expect(seen[0]?.correlationId).not.toBe(seen[1]?.correlationId);
    });
});

describe('startCronScheduler — Healthchecks pings (HOS-1742, TEST:1742:7)', () => {
    const MONITORED = 'billing-reconciliation-sweep';

    beforeEach(() => {
        vi.clearAllMocks();
        mockEnv.HOSPEDA_CRON_ADAPTER = 'node-cron';
        mockRecordCronRun.mockResolvedValue(undefined);
        mockPingHealthchecks.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('pings start then success when the handler returns success', async () => {
        const job = makeJob(MONITORED, () => Promise.resolve(makeSuccessResult()));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockPingHealthchecks.mock.calls.map((call) => call[0])).toEqual([
            { job: MONITORED, signal: 'start' },
            { job: MONITORED, signal: 'success' }
        ]);
        expect(mockRecordCronRun).toHaveBeenCalledOnce();
    });

    it('pings start then fail when the handler returns success === false', async () => {
        const job = makeJob(MONITORED, () => Promise.resolve(makeSoftFailResult(2)));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockPingHealthchecks.mock.calls.map((call) => call[0])).toEqual([
            { job: MONITORED, signal: 'start' },
            { job: MONITORED, signal: 'fail' }
        ]);
    });

    it('pings start then fail when the handler throws', async () => {
        const job = makeJob(MONITORED, () => Promise.reject(new Error('boom')));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockPingHealthchecks.mock.calls.map((call) => call[0])).toEqual([
            { job: MONITORED, signal: 'start' },
            { job: MONITORED, signal: 'fail' }
        ]);
        expect(mockRecordCronRun).toHaveBeenCalledOnce();
    });

    it('does not ping a job outside the monitored list', async () => {
        const job = makeJob('dunning', () => Promise.resolve(makeSuccessResult()));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockPingHealthchecks).not.toHaveBeenCalled();
        expect(mockRecordCronRun).toHaveBeenCalledOnce();
    });

    it('records the run and captures the tick error even if the helper rejects', async () => {
        mockPingHealthchecks.mockRejectedValue(new Error('monitor down'));
        const job = makeJob(MONITORED, () => Promise.reject(new Error('db exploded')));
        mockGetEnabledCronJobs.mockReturnValue([job]);

        const { startCronScheduler } = await import('../../src/cron/bootstrap');
        await startCronScheduler();
        await fireTick();

        expect(mockRecordCronRun).toHaveBeenCalledOnce();
        expect(mockCaptureException).toHaveBeenCalledOnce();
        const [, capturedOpts] = mockCaptureException.mock.calls[0] as [
            unknown,
            Record<string, unknown>
        ];
        expect(capturedOpts).toMatchObject({ level: 'error' });
    });
});
