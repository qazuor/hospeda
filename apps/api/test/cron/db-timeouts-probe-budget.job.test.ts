/**
 * Tests for the db-timeouts-probe-budget manual cron job (HOS-2950).
 *
 * The database is mocked: `withTransaction` hands the job a fake transaction whose
 * `execute` either cuts the probe statement like Postgres would or lets it finish.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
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

import { dbTimeoutsProbeBudgetJob } from '../../src/cron/jobs/db-timeouts-probe-budget.job';

/** Production error shape: DbError > DrizzleQueryError > pg error carrying the SQLSTATE. */
function wrappedPgError({ code, message }: { code: string; message: string }): Error {
    const pgError = Object.assign(new Error(message), { code });
    const drizzle = new Error('Failed query: select pg_sleep(60)', { cause: pgError });
    return new Error('Transaction failed: Failed query', { cause: drizzle });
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

/** Lets the SET LOCAL pass and fails the probe statement. */
function executeFailingOnSleep(error: Error) {
    mockExecute.mockImplementation(async (query: { queryChunks?: unknown[] }) => {
        const text = JSON.stringify(query.queryChunks ?? query);
        if (text.includes('pg_sleep')) throw error;
    });
}

describe('db-timeouts-probe-budget job', () => {
    beforeEach(() => {
        mockExecute.mockReset();
        mockInfo.mockReset();
    });

    it('is manual-only and enabled', () => {
        expect(dbTimeoutsProbeBudgetJob.name).toBe('db-timeouts-probe-budget');
        expect(dbTimeoutsProbeBudgetJob.enabled).toBe(true);
        expect(dbTimeoutsProbeBudgetJob.scheduled).toBe(false);
        expect(dbTimeoutsProbeBudgetJob.exclusive).not.toBe(true);
    });

    it('reports 57014 on the first attempt and an exhausted second attempt', async () => {
        executeFailingOnSleep(
            wrappedPgError({
                code: '57014',
                message: 'canceling statement due to statement timeout'
            })
        );

        const result = await dbTimeoutsProbeBudgetJob.handler(createCtx());

        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({
            firstAttempt: {
                sqlstate: '57014',
                message: expect.stringContaining('statement timeout')
            },
            secondAttempt: { rejectedWithoutSql: true, errorName: 'StatementBudgetExhaustedError' }
        });
        expect(typeof (result.details?.firstAttempt as { elapsedMs: number }).elapsedMs).toBe(
            'number'
        );
        // One info line per observation.
        expect(mockInfo).toHaveBeenCalledTimes(2);
    });

    it('sends no SQL at all on the second attempt', async () => {
        executeFailingOnSleep(
            wrappedPgError({
                code: '57014',
                message: 'canceling statement due to statement timeout'
            })
        );

        await dbTimeoutsProbeBudgetJob.handler(createCtx());

        // First attempt: SET LOCAL + pg_sleep. Second attempt: nothing.
        expect(mockExecute).toHaveBeenCalledTimes(2);
    });

    it('reports success false when the probe statement is NOT cut', async () => {
        mockExecute.mockResolvedValue(undefined);

        const result = await dbTimeoutsProbeBudgetJob.handler(createCtx());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(result.details).toMatchObject({ firstAttempt: { sqlstate: null } });
    });

    it('does not fail when the server words the message differently, SQLSTATE is the check', async () => {
        executeFailingOnSleep(wrappedPgError({ code: '57014', message: 'canceling statement' }));

        const result = await dbTimeoutsProbeBudgetJob.handler(createCtx());

        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({ firstAttempt: { messageMatches: false } });
    });

    it('does not count a matching message with a different SQLSTATE', async () => {
        executeFailingOnSleep(
            wrappedPgError({
                code: '40001',
                message: 'canceling statement due to statement timeout'
            })
        );

        const result = await dbTimeoutsProbeBudgetJob.handler(createCtx());

        expect(result.success).toBe(false);
    });

    it('reports success false when the statement fails with another SQLSTATE', async () => {
        executeFailingOnSleep(wrappedPgError({ code: '40001', message: 'could not serialize' }));

        const result = await dbTimeoutsProbeBudgetJob.handler(createCtx());

        expect(result.success).toBe(false);
        expect(result.details).toMatchObject({ firstAttempt: { sqlstate: '40001' } });
    });

    it('does not touch the database on a dry run', async () => {
        const result = await dbTimeoutsProbeBudgetJob.handler(createCtx({ dryRun: true }));

        expect(result.success).toBe(true);
        expect(mockExecute).not.toHaveBeenCalled();
    });
});
