/**
 * Tests for the db-timeouts-probe-idle manual cron job (HOS-2950).
 *
 * The database and the 35s wait are mocked (fake timers).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mockExecute, mockInfo } = vi.hoisted(() => ({
    mockExecute: vi.fn(),
    mockInfo: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        withTransaction: async (cb: (tx: unknown) => Promise<unknown>) =>
            cb({ execute: mockExecute })
    };
});

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { info: mockInfo, warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { dbTimeoutsProbeIdleJob } from '../../src/cron/jobs/db-timeouts-probe-idle.job';

function createCtx(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: 'run-1',
        correlationId: 'corr-1',
        dryRun: false,
        executionMode: 'manual',
        ...overrides
    };
}

describe('db-timeouts-probe-idle job', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mockExecute.mockReset();
        mockInfo.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('is manual-only and enabled', () => {
        expect(dbTimeoutsProbeIdleJob.name).toBe('db-timeouts-probe-idle');
        expect(dbTimeoutsProbeIdleJob.enabled).toBe(true);
        expect(dbTimeoutsProbeIdleJob.scheduled).toBe(false);
        expect(dbTimeoutsProbeIdleJob.exclusive).not.toBe(true);
    });

    it('reports 25P03 when the server terminates the idle connection', async () => {
        const pgError = Object.assign(
            new Error('terminating connection due to idle-in-transaction timeout'),
            { code: '25P03' }
        );
        mockExecute.mockResolvedValueOnce(undefined).mockRejectedValueOnce(
            new Error('Transaction failed: Failed query', {
                cause: new Error('Failed query: select 1', { cause: pgError })
            })
        );

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await vi.advanceTimersByTimeAsync(35_000);
        const result = await promise;

        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({
            terminated: true,
            sqlstate: '25P03',
            message: expect.stringContaining('idle-in-transaction timeout')
        });
        expect(typeof result.details?.elapsedMs).toBe('number');
        expect(mockInfo).toHaveBeenCalledTimes(1);
    });

    it('reports success false when the connection survives the idle period', async () => {
        mockExecute.mockResolvedValue(undefined);

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await vi.advanceTimersByTimeAsync(35_000);
        const result = await promise;

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(result.details).toMatchObject({ terminated: false, sqlstate: null });
        expect(mockExecute).toHaveBeenCalledTimes(2);
    });

    it('stops sleeping and reports success false when the run is aborted', async () => {
        mockExecute.mockResolvedValue(undefined);
        const controller = new AbortController();

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx({ signal: controller.signal }));
        await vi.advanceTimersByTimeAsync(1_000);
        controller.abort();
        const result = await promise;

        expect(result.success).toBe(false);
        expect(result.details).toMatchObject({ aborted: true, terminated: false });
        // The second statement never ran.
        expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it('does not touch the database on a dry run', async () => {
        const result = await dbTimeoutsProbeIdleJob.handler(createCtx({ dryRun: true }));

        expect(result.success).toBe(true);
        expect(mockExecute).not.toHaveBeenCalled();
    });
});
