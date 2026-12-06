/** @module test/cron/statement-budget (HOS-2781) */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const executed: string[] = [];
const tx = {
    execute: async (q: { queryChunks?: unknown[] }) => {
        executed.push(JSON.stringify(q.queryChunks ?? q));
    }
};

vi.mock('@repo/db', () => ({
    sql: { raw: (text: string) => ({ queryChunks: [text] }) },
    withTransaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx)
}));

import {
    StatementBudgetExhaustedError,
    withStatementBudget
} from '../../src/cron/statement-budget.js';

const NOW = 1_000_000;

describe('withStatementBudget', () => {
    beforeEach(() => {
        executed.length = 0;
    });

    it('uses the full budget when the deadline is far away', async () => {
        await withStatementBudget({
            budgetMs: 120_000,
            deadlineAt: new Date(NOW + 600_000),
            now: () => NOW,
            run: async () => undefined
        });

        expect(executed[0]).toContain('SET LOCAL statement_timeout = 120000');
    });

    it('caps the statement by the time left before the deadline', async () => {
        await withStatementBudget({
            budgetMs: 120_000,
            deadlineAt: new Date(NOW + 10_000),
            now: () => NOW,
            run: async () => undefined
        });

        expect(executed[0]).toContain('SET LOCAL statement_timeout = 10000');
    });

    it('starts nothing once the deadline passed', async () => {
        const run = vi.fn();

        await expect(
            withStatementBudget({
                budgetMs: 120_000,
                deadlineAt: new Date(NOW - 1),
                now: () => NOW,
                run
            })
        ).rejects.toBeInstanceOf(StatementBudgetExhaustedError);

        expect(run).not.toHaveBeenCalled();
        expect(executed).toHaveLength(0);
    });

    it('starts nothing once the run was aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const run = vi.fn();

        await expect(
            withStatementBudget({ budgetMs: 120_000, signal: controller.signal, run })
        ).rejects.toBeInstanceOf(StatementBudgetExhaustedError);

        expect(run).not.toHaveBeenCalled();
    });
});
