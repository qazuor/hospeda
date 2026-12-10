/**
 * DB timeouts probe: statement budget (HOS-2950).
 *
 * Manual-only (`scheduled: false`). Lets a smoke on staging observe that the
 * transaction-local statement budget of `withStatementBudget` really cuts a
 * statement, and that an exhausted budget refuses to send SQL at all. It runs
 * `select pg_sleep(...)` and nothing else: it never touches data.
 *
 * Dispatch: `hops --target=staging cron-trigger db-timeouts-probe-budget --yes`
 * or `POST /api/v1/admin/cron/db-timeouts-probe-budget`.
 *
 * @module cron/jobs/db-timeouts-probe-budget
 */

import { sql } from '@repo/db';
import { apiLogger } from '../../utils/logger.js';
import { StatementBudgetExhaustedError, withStatementBudget } from '../statement-budget.js';
import type { CronJobDefinition } from '../types.js';
import { observeDbError } from './db-timeouts-probe-shared.js';

/** Whole-job timeout. */
const JOB_TIMEOUT_MS = 15_000;

/** Statement budget of the first attempt; well under the job timeout. */
const PROBE_BUDGET_MS = 5_000;

/** The probe statement sleeps far longer than any budget. */
const PROBE_SLEEP_SECONDS = 60;

/** SQLSTATE of `query_canceled`, raised by `statement_timeout`. */
const EXPECTED_SQLSTATE = '57014';

/**
 * Manual probe of the statement budget.
 *
 * Purpose: observe a real `statement_timeout` (57014) and an exhausted budget.
 */
export const dbTimeoutsProbeBudgetJob: CronJobDefinition = {
    name: 'db-timeouts-probe-budget',
    description:
        'Manual probe (HOS-2950): runs pg_sleep under a statement budget and expects SQLSTATE 57014, then expects an exhausted budget to refuse SQL. Touches no data.',
    schedule: '0 0 1 1 *', // Never ticked: `scheduled: false`.
    enabled: true,
    scheduled: false,
    timeoutMs: JOB_TIMEOUT_MS,
    exclusive: false,

    handler: async (ctx) => {
        const { startedAt, dryRun } = ctx;
        const elapsed = () => Date.now() - startedAt.getTime();

        if (dryRun) {
            return {
                success: true,
                message: 'Dry run - no probe executed',
                processed: 0,
                errors: 0,
                durationMs: elapsed(),
                details: { dryRun: true }
            };
        }

        // First attempt: the statement must be cut by the budget.
        const firstStartedAt = Date.now();
        let firstSqlstate: string | null = null;
        let firstMessage = 'statement was not cut: it completed';
        let firstChain: readonly string[] = [];
        try {
            await withStatementBudget({
                budgetMs: PROBE_BUDGET_MS,
                deadlineAt: ctx.deadlineAt,
                signal: ctx.signal,
                run: (tx) => tx.execute(sql.raw(`select pg_sleep(${PROBE_SLEEP_SECONDS})`))
            });
        } catch (error) {
            const observed = observeDbError({ error });
            firstSqlstate = observed.sqlstate;
            firstMessage = observed.message;
            firstChain = observed.chain;
        }
        const firstElapsedMs = Date.now() - firstStartedAt;
        // The SQLSTATE is the check; the message is corroboration only, so a different
        // server wording cannot produce a false failure.
        const firstOk = firstSqlstate === EXPECTED_SQLSTATE;
        const messageMatches = /statement timeout/i.test(firstMessage);
        apiLogger.info(
            `db-timeouts-probe-budget first attempt: sqlstate=${firstSqlstate ?? 'none'} elapsedMs=${firstElapsedMs} budgetMs=${PROBE_BUDGET_MS} expected=${firstOk} messageMatches=${messageMatches} message="${firstMessage}"`,
            'DB_TIMEOUTS_PROBE'
        );

        // Second attempt: a deadline already in the past must refuse before any SQL.
        let runInvoked = false;
        let secondErrorName: string | null = null;
        try {
            await withStatementBudget({
                budgetMs: PROBE_BUDGET_MS,
                deadlineAt: new Date(Date.now() - 1),
                signal: ctx.signal,
                run: async () => {
                    runInvoked = true;
                }
            });
        } catch (error) {
            secondErrorName = error instanceof Error ? error.name : String(error);
        }
        const rejectedWithoutSql =
            !runInvoked && secondErrorName === StatementBudgetExhaustedError.name;
        apiLogger.info(
            `db-timeouts-probe-budget second attempt: rejectedWithoutSql=${rejectedWithoutSql} errorName=${secondErrorName ?? 'none'}`,
            'DB_TIMEOUTS_PROBE'
        );

        const success = firstOk && rejectedWithoutSql;
        return {
            success,
            message: success
                ? 'Statement budget behaved as expected: 57014 on the first attempt, exhausted on the second'
                : 'Statement budget did NOT behave as expected: see details',
            processed: 2,
            errors: success ? 0 : 1,
            durationMs: elapsed(),
            details: {
                expectedSqlstate: EXPECTED_SQLSTATE,
                firstAttempt: {
                    sqlstate: firstSqlstate,
                    message: firstMessage,
                    messageMatches,
                    elapsedMs: firstElapsedMs,
                    budgetMs: PROBE_BUDGET_MS,
                    chain: firstChain
                },
                secondAttempt: {
                    rejectedWithoutSql,
                    errorName: secondErrorName
                }
            }
        };
    }
};
