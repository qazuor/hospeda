/**
 * DB timeouts probe: idle in transaction (HOS-2950).
 *
 * Manual-only (`scheduled: false`). Opens a transaction on the real API pool,
 * runs `select 1`, stays silent for longer than `idle_in_transaction_session_timeout`
 * (30s) and runs `select 1` again, expecting the server to have terminated the
 * connection (SQLSTATE 25P03). It never touches data.
 *
 * Dispatch: `hops --target=staging cron-trigger db-timeouts-probe-idle --yes`
 * or `POST /api/v1/admin/cron/db-timeouts-probe-idle`.
 *
 * The server kills a CHECKED-OUT connection, which pg reports as an `error` event on
 * the client. `pool.on('error')` (utils/database.ts) only covers idle clients, so the
 * safety net is the process-level `uncaughtException` handler in `src/index.ts`, which
 * logs and does not exit. The outcome of this probe on staging is the evidence.
 *
 * @module cron/jobs/db-timeouts-probe-idle
 */

import { sql, withTransaction } from '@repo/db';
import { apiLogger } from '../../utils/logger.js';
import type { CronJobDefinition } from '../types.js';
import { observeDbError } from './db-timeouts-probe-shared.js';

/** Whole-job timeout. */
const JOB_TIMEOUT_MS = 60_000;

/** Silence inside the transaction: above the pool's 30s idle-in-transaction timeout. */
const IDLE_MS = 35_000;

/** SQLSTATE of `idle_in_transaction_session_timeout`. */
const EXPECTED_SQLSTATE = '25P03';

/** Thrown inside the transaction when the run is aborted while it sleeps. */
class ProbeAbortedError extends Error {
    constructor() {
        super('Probe aborted by the cron runner');
        this.name = 'ProbeAbortedError';
    }
}

/** Sleeps `ms`, rejecting early when `signal` aborts. */
function sleep({ ms, signal }: { readonly ms: number; readonly signal?: AbortSignal }) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new ProbeAbortedError());
        const onAbort = () => {
            clearTimeout(timer);
            reject(new ProbeAbortedError());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Manual probe of the idle-in-transaction timeout.
 *
 * Purpose: observe a real `idle_in_transaction_session_timeout` kill on the API pool.
 */
export const dbTimeoutsProbeIdleJob: CronJobDefinition = {
    name: 'db-timeouts-probe-idle',
    description:
        'Manual probe (HOS-2950): holds a transaction idle for 35s on the API pool and expects the server to terminate it (SQLSTATE 25P03). Touches no data.',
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

        const probeStartedAt = Date.now();
        let sqlstate: string | null = null;
        let message = 'connection was not terminated: the second statement completed';
        let chain: readonly string[] = [];
        let aborted = false;
        try {
            await withTransaction(async (tx) => {
                await tx.execute(sql`select 1`);
                await sleep({ ms: IDLE_MS, signal: ctx.signal });
                await tx.execute(sql`select 1`);
            });
        } catch (error) {
            const observed = observeDbError({ error });
            sqlstate = observed.sqlstate;
            message = observed.message;
            chain = observed.chain;
            aborted = chain.some((link) => link === 'Probe aborted by the cron runner');
        }
        const elapsedMs = Date.now() - probeStartedAt;
        const terminated =
            !aborted &&
            (sqlstate === EXPECTED_SQLSTATE ||
                /idle-in-transaction timeout/i.test(message) ||
                chain.some((link) => /idle-in-transaction timeout/i.test(link)));
        apiLogger.info(
            `db-timeouts-probe-idle: terminated=${terminated} sqlstate=${sqlstate ?? 'none'} elapsedMs=${elapsedMs} idleMs=${IDLE_MS} aborted=${aborted} message="${message}"`,
            'DB_TIMEOUTS_PROBE'
        );

        return {
            success: terminated,
            message: terminated
                ? 'Connection terminated by idle_in_transaction_session_timeout as expected'
                : aborted
                  ? 'Probe aborted before the idle timeout could be observed'
                  : 'Connection was NOT terminated as expected: see details',
            processed: 1,
            errors: terminated ? 0 : 1,
            durationMs: elapsed(),
            details: {
                expectedSqlstate: EXPECTED_SQLSTATE,
                idleMs: IDLE_MS,
                terminated,
                aborted,
                sqlstate,
                message,
                elapsedMs,
                chain
            }
        };
    }
};
