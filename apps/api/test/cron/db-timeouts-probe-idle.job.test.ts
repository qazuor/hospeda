/**
 * Tests for the db-timeouts-probe-idle manual cron job (HOS-2950).
 *
 * The pool, the client and the 35s wait are faked. The client reproduces what node-pg
 * does when Postgres kills an idle-in-transaction connection: the FATAL 25P03 arrives as
 * an `error` EVENT while no query is in flight, and the next query rejects generically.
 */

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mockPoolExecute, mockInfo, mockGetPool } = vi.hoisted(() => ({
    mockPoolExecute: vi.fn(),
    mockInfo: vi.fn(),
    mockGetPool: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        withTransaction: async (cb: (tx: unknown) => Promise<unknown>) =>
            cb({ execute: mockPoolExecute })
    };
});

vi.mock('../../src/utils/database', () => ({ getDatabasePool: mockGetPool }));

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { info: mockInfo, warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { dbTimeoutsProbeIdleJob } from '../../src/cron/jobs/db-timeouts-probe-idle.job';

class FakeClient extends EventEmitter {
    queries: string[] = [];
    release = vi.fn();
    /** Called for every query; return a promise to reject or resolve. */
    onQuery: (sql: string, index: number) => Promise<unknown> = async () => undefined;
    query = vi.fn(async (sql: string) => {
        this.queries.push(sql);
        return this.onQuery(sql, this.queries.length);
    });
}

function pgFatal({ code, message }: { code: string; message: string }) {
    return Object.assign(new Error(message), { code });
}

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
    let client: FakeClient;

    beforeEach(() => {
        vi.useFakeTimers();
        client = new FakeClient();
        mockGetPool.mockReset();
        mockGetPool.mockReturnValue({ connect: async () => client });
        mockPoolExecute.mockReset();
        mockPoolExecute.mockResolvedValue(undefined);
        mockInfo.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    /** Server kills the connection mid-sleep; the 4th query is the one that finds it dead. */
    function killDuringSleep(event: { code: string; message: string }) {
        client.onQuery = async (_sql, index) => {
            if (index === 3)
                throw new Error('Client has encountered a connection error and is not queryable');
        };
        return async () => {
            await vi.advanceTimersByTimeAsync(30_000);
            client.emit('error', pgFatal(event));
            await vi.advanceTimersByTimeAsync(5_000);
        };
    }

    it('is manual-only and enabled', () => {
        expect(dbTimeoutsProbeIdleJob.name).toBe('db-timeouts-probe-idle');
        expect(dbTimeoutsProbeIdleJob.enabled).toBe(true);
        expect(dbTimeoutsProbeIdleJob.scheduled).toBe(false);
        expect(dbTimeoutsProbeIdleJob.exclusive).not.toBe(true);
    });

    it('reports success from the 25P03 error EVENT, not from the generic rejection', async () => {
        const play = killDuringSleep({
            code: '25P03',
            message: 'terminating connection due to idle-in-transaction timeout'
        });

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await play();
        const result = await promise;

        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({
            terminated: true,
            clientErrorEvents: [{ sqlstate: '25P03' }],
            queryRejection: { sqlstate: null },
            poolHealthyAfter: true
        });
        expect(result.details?.evidence).toEqual([
            'client-error-event-25P03',
            'generic-not-queryable-rejection (corroboration only)'
        ]);
        expect(typeof result.details?.elapsedMs).toBe('number');
    });

    it('does not count a message-only match with a different SQLSTATE', async () => {
        const play = killDuringSleep({
            code: '57P01',
            message: 'terminating connection due to idle-in-transaction timeout'
        });

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await play();
        const result = await promise;

        expect(result.success).toBe(false);
        expect(result.details).toMatchObject({ terminated: false });
    });

    it('does not count a generic rejection alone', async () => {
        client.onQuery = async (_sql, index) => {
            if (index === 3) throw new Error('Connection terminated');
        };

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await vi.advanceTimersByTimeAsync(35_000);
        const result = await promise;

        expect(result.success).toBe(false);
        expect(result.details?.evidence).toEqual([
            'generic-not-queryable-rejection (corroboration only)'
        ]);
    });

    it('releases the dead client with an error so the pool destroys it', async () => {
        const play = killDuringSleep({
            code: '25P03',
            message: 'terminating connection due to idle-in-transaction timeout'
        });

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await play();
        const result = await promise;

        expect(client.release).toHaveBeenCalledTimes(1);
        expect(client.release.mock.calls[0]?.[0]).toBeTruthy();
        expect(result.details).toMatchObject({ releasedWithError: true });
    });

    it('leaves an error listener on the client so no event goes unhandled', async () => {
        const play = killDuringSleep({
            code: '25P03',
            message: 'terminating connection due to idle-in-transaction timeout'
        });

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await play();
        await promise;

        // EventEmitter throws on an 'error' emit with no listener.
        expect(client.listenerCount('error')).toBeGreaterThan(0);
        expect(() => client.emit('error', new Error('late event'))).not.toThrow();
    });

    it('reports poolHealthyAfter false when the pool path fails afterwards', async () => {
        const play = killDuringSleep({
            code: '25P03',
            message: 'terminating connection due to idle-in-transaction timeout'
        });
        mockPoolExecute.mockRejectedValue(new Error('pool down'));

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await play();
        const result = await promise;

        expect(result.details).toMatchObject({ poolHealthyAfter: false });
    });

    it('reports success false and rolls back when the connection survives', async () => {
        const promise = dbTimeoutsProbeIdleJob.handler(createCtx());
        await vi.advanceTimersByTimeAsync(35_000);
        const result = await promise;

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(client.queries).toEqual(['BEGIN', 'select 1', 'select 1', 'ROLLBACK']);
        expect(client.release).toHaveBeenCalledWith();
    });

    it('stops sleeping and reports success false when the run is aborted', async () => {
        const controller = new AbortController();

        const promise = dbTimeoutsProbeIdleJob.handler(createCtx({ signal: controller.signal }));
        await vi.advanceTimersByTimeAsync(1_000);
        controller.abort();
        const result = await promise;

        expect(result.success).toBe(false);
        expect(result.details).toMatchObject({ aborted: true, terminated: false });
        expect(client.release).toHaveBeenCalledTimes(1);
    });

    it('fails cleanly when the pool is not initialized', async () => {
        mockGetPool.mockReturnValue(null);

        const result = await dbTimeoutsProbeIdleJob.handler(createCtx());

        expect(result.success).toBe(false);
    });

    it('does not touch the database on a dry run', async () => {
        const result = await dbTimeoutsProbeIdleJob.handler(createCtx({ dryRun: true }));

        expect(result.success).toBe(true);
        expect(mockGetPool).not.toHaveBeenCalled();
    });
});
