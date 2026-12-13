/**
 * Transaction-local statement budget for bulk cron work (HOS-2781).
 *
 * The API pool caps every statement at `DATABASE_SESSION_TIMEOUTS_MS.statement_timeout`
 * (30s), which is right for HTTP requests. A cron that legitimately runs one long
 * statement (a month-wide aggregation, an unbounded retention delete) must raise
 * the cap for its own transaction only. `SET LOCAL` reverts at COMMIT/ROLLBACK, so
 * the pooled connection goes back with the pool default.
 *
 * Audit (every job in `schedules.manifest.ts`): only jobs whose single statement
 * scales with a telemetry table need this: `view-monthly-rollup` and
 * `entity-views-purge`. `search-index-refresh` sets its own `SET LOCAL`. The rest
 * run indexed, bounded per-row or per-page statements, or use their own pool
 * (`session-recording-retention`).
 *
 * @module cron/statement-budget
 */

import { sql, withTransaction } from '@repo/db';

/** Transaction client handed to `run`. */
export type StatementBudgetTx = Parameters<Parameters<typeof withTransaction>[0]>[0];

/** Thrown instead of starting work once the run's deadline passed or it was aborted. */
export class StatementBudgetExhaustedError extends Error {
    constructor() {
        super('Cron deadline reached or run aborted: not starting another statement');
        this.name = 'StatementBudgetExhaustedError';
    }
}

/**
 * Runs `run` in a transaction whose statements may take up to the budget.
 *
 * The budget is `min(budgetMs, time left before deadlineAt)`: a statement can never
 * outlive the runner's deadline. The deadline is checked before the transaction is
 * requested AND again once it is held, right before the statement, because waiting
 * for a pooled connection can cross it; past the deadline (or once aborted) nothing runs.
 *
 * @param params.budgetMs - Upper bound for the statement timeout, in ms.
 * @param params.deadlineAt - Runner deadline (`ctx.deadlineAt`), when supplied.
 * @param params.signal - Runner abort signal (`ctx.signal`), when supplied.
 * @param params.now - Clock, injectable for tests.
 * @param params.run - Work to run; receives the transaction client to pass to the
 *   model methods.
 * @returns Whatever `run` returns.
 * @throws {StatementBudgetExhaustedError} When the deadline passed or the run was aborted.
 */
export async function withStatementBudget<T>({
    budgetMs,
    deadlineAt,
    signal,
    now = Date.now,
    run
}: {
    readonly budgetMs: number;
    readonly deadlineAt?: Date;
    readonly signal?: AbortSignal;
    readonly now?: () => number;
    readonly run: (tx: StatementBudgetTx) => Promise<T>;
}): Promise<T> {
    /** Budget left at this very moment, or `null` when no statement may start. */
    const budgetNow = (): number | null => {
        const remaining = deadlineAt ? deadlineAt.getTime() - now() : Number.POSITIVE_INFINITY;
        if (signal?.aborted || remaining <= 0) return null;
        return Math.max(1, Math.trunc(Math.min(budgetMs, remaining)));
    };

    if (budgetNow() === null) throw new StatementBudgetExhaustedError();
    return withTransaction(async (tx) => {
        // Acquiring the transaction can wait on the pool: the deadline may have passed
        // meanwhile, so decide again, with the time left NOW, right before the statement.
        const ms = budgetNow();
        if (ms === null) throw new StatementBudgetExhaustedError();
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${ms}`));
        // SET LOCAL is itself a round trip: decide once more, immediately before the work.
        if (budgetNow() === null) throw new StatementBudgetExhaustedError();
        return run(tx);
    });
}
