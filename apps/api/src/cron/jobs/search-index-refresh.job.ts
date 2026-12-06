/**
 * Search Index Refresh Cron Job
 *
 * Refreshes the `search_index` materialized view so full-text search
 * results stay up-to-date with recently created or updated content.
 *
 * Schedule: Every 6 hours (0 *​/6 * * *)
 * The materialized view is refreshed CONCURRENTLY so reads are not blocked.
 *
 * @module cron/jobs/search-index-refresh
 */

import { getDb } from '@repo/db';
import { sql } from 'drizzle-orm';
import type { CronJobDefinition } from '../types.js';

/** Whole-job budget; the refresh statement may use all of it (HOS-2781). */
const JOB_TIMEOUT_MS = 120_000;
const REFRESH_STATEMENT_TIMEOUT_MS = JOB_TIMEOUT_MS;

/**
 * Search index refresh cron job definition
 *
 * Schedule: Every 6 hours
 * Purpose: Keep the search_index materialized view current
 */
export const searchIndexRefreshJob: CronJobDefinition = {
    name: 'search-index-refresh',
    description: 'Refresh the search_index materialized view for full-text search',
    schedule: '0 */6 * * *',
    enabled: true,
    timeoutMs: JOB_TIMEOUT_MS,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        logger.info('Starting search index refresh', {
            dryRun,
            startedAt: startedAt.toISOString()
        });

        if (dryRun) {
            const durationMs = Date.now() - startedAt.getTime();
            return {
                success: true,
                message: 'Dry run - Would refresh search_index materialized view',
                processed: 0,
                errors: 0,
                durationMs,
                details: { dryRun: true }
            };
        }

        try {
            const db = getDb();
            // The pool caps statements at 30s (HOS-2781); this refresh grows with the
            // catalog and the job itself is allowed `timeoutMs`, so lift the cap for
            // this transaction only. SET LOCAL needs a transaction to take effect.
            await db.transaction(async (tx) => {
                await tx.execute(
                    sql.raw(`SET LOCAL statement_timeout = ${REFRESH_STATEMENT_TIMEOUT_MS}`)
                );
                await tx.execute(sql`REFRESH MATERIALIZED VIEW CONCURRENTLY search_index`);
            });

            const durationMs = Date.now() - startedAt.getTime();

            logger.info('Search index refresh completed', { durationMs });

            return {
                success: true,
                message: `Successfully refreshed search_index materialized view in ${durationMs}ms`,
                processed: 1,
                errors: 0,
                durationMs
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const errorStack = error instanceof Error ? error.stack : undefined;

            logger.error('Search index refresh failed', {
                error: errorMessage,
                stack: errorStack
            });

            const durationMs = Date.now() - startedAt.getTime();

            return {
                success: false,
                message: `Failed to refresh search_index: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs,
                details: { error: errorMessage, stack: errorStack }
            };
        }
    }
};
