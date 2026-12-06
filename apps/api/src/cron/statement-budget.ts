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

/**
 * Runs `run` in a transaction whose statements may take up to `budgetMs`.
 *
 * @param params.budgetMs - Statement timeout for this transaction, in ms. Keep it at
 *   or below the job's own `timeoutMs`.
 * @param params.run - Work to run; receives the transaction client to pass to the
 *   model methods.
 * @returns Whatever `run` returns.
 */
export async function withStatementBudget<T>({
    budgetMs,
    run
}: {
    readonly budgetMs: number;
    readonly run: (tx: StatementBudgetTx) => Promise<T>;
}): Promise<T> {
    const ms = Math.max(1, Math.trunc(budgetMs));
    return withTransaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${ms}`));
        return run(tx);
    });
}
