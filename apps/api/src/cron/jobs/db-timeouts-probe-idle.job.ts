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
 * The server kills a CHECKED-OUT connection while no query is in flight, so pg reports
 * the FATAL 25P03 as an `error` event on the client, and the next query rejects with a
 * generic "not queryable"/"terminated" error that carries no SQLSTATE. `pool.on('error')`
 * only covers idle clients, so the probe checks the client out of the pool itself and
 * listens to that event: the 25P03 seen there is the primary evidence. The generic
 * rejection is only corroboration. The listener also keeps the event from reaching
 * `uncaughtException`. The dead client is released with an error so the pool destroys it.
 *
 * @module cron/jobs/db-timeouts-probe-idle
 */

import { sql, withTransaction } from '@repo/db';
import { getDatabasePool } from '../../utils/database.js';
import { apiLogger } from '../../utils/logger.js';
import type { CronJobDefinition } from '../types.js';
import { observeDbError } from './db-timeouts-probe-shared.js';

/** Whole-job timeout. */
const JOB_TIMEOUT_MS = 60_000;

/** Silence inside the transaction: above the pool's 30s idle-in-transaction timeout. */
const IDLE_MS = 35_000;

/** SQLSTATE of `idle_in_transaction_session_timeout`. */
const EXPECTED_SQLSTATE = '25P03';

/** Generic rejections pg raises on a client the server already killed. */
const GENERIC_DEAD_CLIENT = /not queryable|connection terminated|connection error/i;

/** Thrown when the run is aborted while the probe sleeps. */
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
        const fail = (message: string, details: Record<string, unknown> = {}) => ({
            success: false,
            message,
            processed: 0,
            errors: 1,
            durationMs: elapsed(),
            details
        });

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

        const pool = getDatabasePool();
        if (!pool) return fail('Database pool is not initialized');

        const probeStartedAt = Date.now();
        const client = await pool.connect();
        // Server-side kills of a checked-out client arrive here. The listener stays attached
        // after release: a late event on the destroyed client must not go unhandled.
        const clientEvents: { sqlstate: string | null; message: string }[] = [];
        client.on('error', (error: unknown) => {
            const observed = observeDbError({ error });
            clientEvents.push({ sqlstate: observed.sqlstate, message: observed.message });
        });

        let queryError: unknown = null;
        let aborted = false;
        try {
            await client.query('BEGIN');
            await client.query('select 1');
            await sleep({ ms: IDLE_MS, signal: ctx.signal });
            await client.query('select 1');
        } catch (error) {
            queryError = error;
            aborted = error instanceof ProbeAbortedError;
        }

        const rejection = queryError && !aborted ? observeDbError({ error: queryError }) : null;
        const eventSeen = clientEvents.some((event) => event.sqlstate === EXPECTED_SQLSTATE);
        const rejectionSeen = rejection?.sqlstate === EXPECTED_SQLSTATE;
        const genericRejection =
            rejection?.chain.some((link) => GENERIC_DEAD_CLIENT.test(link)) ?? false;
        const evidence = [
            ...(eventSeen ? ['client-error-event-25P03'] : []),
            ...(rejectionSeen ? ['query-rejection-25P03'] : []),
            ...(genericRejection ? ['generic-not-queryable-rejection (corroboration only)'] : [])
        ];
        const terminated = !aborted && (eventSeen || rejectionSeen);

        // Release: any error destroys the client, so a dead one never returns to the pool.
        if (queryError || clientEvents.length > 0) {
            client.release(queryError instanceof Error ? queryError : true);
        } else {
            try {
                await client.query('ROLLBACK');
                client.release();
            } catch (error) {
                client.release(error instanceof Error ? error : true);
            }
        }
        const releasedWithError = Boolean(queryError) || clientEvents.length > 0;

        // The pool must still serve requests through the normal path.
        let poolHealthyAfter = false;
        try {
            await withTransaction(async (tx) => {
                await tx.execute(sql`select 1`);
            });
            poolHealthyAfter = true;
        } catch {
            poolHealthyAfter = false;
        }

        const elapsedMs = Date.now() - probeStartedAt;
        apiLogger.info(
            `db-timeouts-probe-idle: terminated=${terminated} evidence=[${evidence.join(', ')}] eventSqlstates=[${clientEvents.map((e) => e.sqlstate ?? 'none').join(', ')}] elapsedMs=${elapsedMs} idleMs=${IDLE_MS} aborted=${aborted} releasedWithError=${releasedWithError} poolHealthyAfter=${poolHealthyAfter}`,
            'DB_TIMEOUTS_PROBE'
        );

        return {
            success: terminated,
            message: terminated
                ? 'Connection terminated by idle_in_transaction_session_timeout as expected'
                : aborted
                  ? 'Probe aborted before the idle timeout could be observed'
                  : 'Connection was NOT terminated with 25P03 as expected: see details',
            processed: 1,
            errors: terminated ? 0 : 1,
            durationMs: elapsed(),
            details: {
                expectedSqlstate: EXPECTED_SQLSTATE,
                idleMs: IDLE_MS,
                terminated,
                aborted,
                evidence,
                clientErrorEvents: clientEvents,
                queryRejection: rejection
                    ? { sqlstate: rejection.sqlstate, message: rejection.message }
                    : null,
                releasedWithError,
                poolHealthyAfter,
                elapsedMs
            }
        };
    }
};
