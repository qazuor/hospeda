/** @module test/utils/database-session-timeouts (HOS-2781) */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { poolCtor, executed, txCalled } = vi.hoisted(() => ({
    poolCtor: vi.fn(),
    executed: [] as string[],
    txCalled: { count: 0 }
}));

vi.mock('pg', () => ({
    Pool: vi.fn().mockImplementation(function (config: unknown) {
        poolCtor(config);
        return {
            connect: async () => ({ query: async () => ({}), release: () => undefined }),
            on: () => undefined,
            end: async () => undefined
        };
    })
}));

const fakeTx = {
    execute: async (q: { queryChunks?: unknown[] }) => {
        executed.push(JSON.stringify(q.queryChunks ?? q));
    }
};

vi.mock('@repo/db', () => ({
    initializeDb: vi.fn(),
    sql: Object.assign((strings: TemplateStringsArray) => ({ queryChunks: [strings.join('')] }), {
        raw: (text: string) => ({ queryChunks: [text] })
    }),
    withTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        txCalled.count += 1;
        return fn(fakeTx);
    },
    getDb: () => ({
        transaction: async (fn: (tx: unknown) => Promise<void>) => {
            txCalled.count += 1;
            await fn({
                execute: async (q: { queryChunks?: unknown[] }) => {
                    executed.push(JSON.stringify(q.queryChunks ?? q));
                }
            });
        }
    })
}));

import { searchIndexRefreshJob } from '../../src/cron/jobs/search-index-refresh.job.js';
import { initializeDatabase } from '../../src/utils/database.js';
import { getDatabasePoolConfig } from '../../src/utils/env-config-helpers.js';

vi.mock('../../src/utils/env.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/env.js')>();
    return { ...actual, env: { HOSPEDA_DATABASE_URL: 'postgresql://u:p@localhost:5432/x' } };
});

describe('API Postgres pool session timeouts', () => {
    beforeEach(() => {
        poolCtor.mockClear();
        executed.length = 0;
        txCalled.count = 0;
    });

    it('configures statement, lock and idle-in-transaction timeouts', () => {
        const config = getDatabasePoolConfig();
        expect(config.statement_timeout).toBe(30_000);
        expect(config.lock_timeout).toBe(10_000);
        expect(config.idle_in_transaction_session_timeout).toBe(30_000);
    });

    it('passes them to the pg Pool', async () => {
        await initializeDatabase();
        expect(poolCtor).toHaveBeenCalledTimes(1);
        expect(poolCtor.mock.calls[0]?.[0]).toMatchObject({
            statement_timeout: 30_000,
            lock_timeout: 10_000,
            idle_in_transaction_session_timeout: 30_000
        });
    });

    it('lets the search index refresh outlive the pool statement timeout', async () => {
        const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
        const result = await searchIndexRefreshJob.handler({
            logger,
            startedAt: new Date(),
            dryRun: false
        } as never);
        expect(result.success).toBe(true);
        expect(txCalled.count).toBe(1);
        expect(executed[0]).toContain('SET LOCAL statement_timeout = 120000');
        expect(executed[1]).toContain('REFRESH MATERIALIZED VIEW CONCURRENTLY');
    });

    it('caps the refresh by the runner deadline and never starts it past it', async () => {
        const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };

        await searchIndexRefreshJob.handler({
            logger,
            startedAt: new Date(),
            dryRun: false,
            deadlineAt: new Date(Date.now() + 15_000)
        } as never);
        expect(executed[0]).toMatch(/SET LOCAL statement_timeout = (1[0-5]\d{3}|[1-9]\d{3})\b/);
        expect(executed[0]).not.toContain('120000');

        executed.length = 0;
        const late = await searchIndexRefreshJob.handler({
            logger,
            startedAt: new Date(),
            dryRun: false,
            deadlineAt: new Date(Date.now() - 1)
        } as never);
        expect(late.success).toBe(false);
        expect(executed).toHaveLength(0);
    });
});
