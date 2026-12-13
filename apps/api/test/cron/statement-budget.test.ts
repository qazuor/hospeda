/** @module test/cron/statement-budget (HOS-2781) */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const executed: string[] = [];
/** Runs after each statement: simulates time passing during a round trip. */
let afterStatement: () => void = () => undefined;
const tx = {
    execute: async (q: { queryChunks?: unknown[] }) => {
        executed.push(JSON.stringify(q.queryChunks ?? q));
        afterStatement();
    }
};

/** Runs before the transaction callback: simulates waiting for a pooled connection. */
let onAcquire: () => void = () => undefined;

vi.mock('@repo/db', () => ({
    sql: { raw: (text: string) => ({ queryChunks: [text] }) },
    withTransaction: async (cb: (t: unknown) => Promise<unknown>) => {
        onAcquire();
        return cb(tx);
    }
}));

import {
    StatementBudgetExhaustedError,
    withStatementBudget
} from '../../src/cron/statement-budget.js';

const NOW = 1_000_000;

describe('withStatementBudget', () => {
    beforeEach(() => {
        executed.length = 0;
        onAcquire = () => undefined;
        afterStatement = () => undefined;
    });

    it('rechecks the deadline once the transaction is held: the bulk statement never runs', async () => {
        let clock = NOW;
        onAcquire = () => {
            clock = NOW + 60_000; // waiting for the connection crossed the deadline
        };
        const run = vi.fn();

        await expect(
            withStatementBudget({
                budgetMs: 120_000,
                deadlineAt: new Date(NOW + 30_000),
                now: () => clock,
                run
            })
        ).rejects.toBeInstanceOf(StatementBudgetExhaustedError);

        expect(run).not.toHaveBeenCalled();
        expect(executed).toHaveLength(0);
    });

    it('rechecks the deadline after SET LOCAL: run never starts when it crossed it', async () => {
        let clock = NOW;
        afterStatement = () => {
            clock = NOW + 60_000; // the SET LOCAL round trip crossed the deadline
        };
        const run = vi.fn();

        await expect(
            withStatementBudget({
                budgetMs: 120_000,
                deadlineAt: new Date(NOW + 30_000),
                now: () => clock,
                run
            })
        ).rejects.toBeInstanceOf(StatementBudgetExhaustedError);

        expect(run).not.toHaveBeenCalled();
    });

    it('rechecks the abort signal after SET LOCAL', async () => {
        const controller = new AbortController();
        afterStatement = () => controller.abort();
        const run = vi.fn();

        await expect(
            withStatementBudget({ budgetMs: 120_000, signal: controller.signal, run })
        ).rejects.toBeInstanceOf(StatementBudgetExhaustedError);

        expect(run).not.toHaveBeenCalled();
    });

    it('caps SET LOCAL by the time left after acquiring, not before', async () => {
        let clock = NOW;
        onAcquire = () => {
            clock = NOW + 25_000;
        };

        await withStatementBudget({
            budgetMs: 120_000,
            deadlineAt: new Date(NOW + 30_000),
            now: () => clock,
            run: async () => undefined
        });

        expect(executed[0]).toContain('SET LOCAL statement_timeout = 5000');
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
