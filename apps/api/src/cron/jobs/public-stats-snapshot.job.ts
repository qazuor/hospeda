/**
 * Public Stats Snapshot Job (HOS-3217)
 *
 * Writes the daily snapshot behind the public sales stats page: 4 scopes (the
 * whole platform and each vertical) x 7 preset ranges = 28 rows for the last full
 * market day, all or nothing. Umami is read only here, never on a page visit.
 *
 * If a Umami read still fails after its retries nothing is written, the previous
 * snapshot stays in force, the cause is logged and the run is reported FAILED so
 * the admin cron screen shows red. A dry run composes and logs without writing.
 * Umami not configured (any of the three env vars missing): the job logs why and
 * writes nothing; outside production that is a successful no-op, in production a
 * failure (same criterion as `session-recording-retention`).
 *
 * Schedule: daily at 02:50 Buenos Aires time, BEFORE `entity-views-purge` (03:30),
 * which deletes the live click and view rows this job still reads. After a
 * successful write the rows older than 35 days are purged.
 *
 * @module cron/jobs/public-stats-snapshot
 */

import type { CronJobDefinition } from '../types.js';

/** Job definition. */
export const publicStatsSnapshotJob: CronJobDefinition = {
    name: 'public-stats-snapshot',
    description:
        'Write the daily snapshot of the public sales stats page: 4 scopes x 7 ranges from Umami and the DB, all or nothing (HOS-3217)',
    schedule: '50 2 * * *',
    enabled: true,
    // NOT `exclusive`: mp-cron-stagger.guard.test.ts reserves it for Mercado Pago callers
    // and fails a stale one. Overlap is harmless instead: the write is an idempotent upsert
    // keyed on (date, scope, range), and the run's signal (set by the runner for every job)
    // stops a run that outlived its budget from writing after it was abandoned.
    timeoutMs: 600_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal } = ctx;
        const elapsed = () => Date.now() - startedAt.getTime();

        try {
            // Lazy imports keep the DB singleton and env out of module top-level
            // (same reason as the sibling jobs).
            const { PublicStatsService, createPublicStatsDbPort } = await import(
                '@repo/service-core'
            );
            const { apiLogger } = await import('../../utils/logger.js');
            const { env } = await import('../../utils/env.js');
            const { createUmamiSiteStatsClient } = await import(
                '../../lib/umami-site-stats-client.js'
            );

            const baseUrl = env.HOSPEDA_UMAMI_URL;
            const websiteId = env.HOSPEDA_UMAMI_WEBSITE_ID_WEB;
            const apiKey = env.HOSPEDA_UMAMI_API_KEY;
            if (!baseUrl || !websiteId || !apiKey) {
                const production = env.NODE_ENV === 'production';
                const message =
                    'Umami is not configured (HOSPEDA_UMAMI_URL, HOSPEDA_UMAMI_WEBSITE_ID_WEB and HOSPEDA_UMAMI_API_KEY are all needed)';
                if (production) logger.error(`Public stats snapshot cannot run: ${message}`);
                else logger.warn(`Public stats snapshot skipped: ${message}`);
                return {
                    success: !production,
                    message: production ? `Cannot run: ${message}` : `Skipped: ${message}`,
                    processed: 0,
                    errors: production ? 1 : 0,
                    durationMs: elapsed(),
                    details: { skipped: true, reason: 'UMAMI_NOT_CONFIGURED' }
                };
            }

            const service = new PublicStatsService({ logger: apiLogger });
            const result = await service.generateSnapshot({
                now: startedAt,
                umami: createUmamiSiteStatsClient({ baseUrl, websiteId, apiKey }),
                db: createPublicStatsDbPort(),
                dryRun,
                ...(signal ? { signal } : {})
            });
            logger.info('Public stats snapshot completed', { ...result, dryRun });
            return {
                success: true,
                message: dryRun
                    ? `Dry run: composed ${result.rowsComposed} rows for ${result.snapshotDate}, nothing written`
                    : `Wrote ${result.rowsWritten} rows for ${result.snapshotDate}, purged ${result.rowsPurged} old rows`,
                processed: result.rowsWritten,
                errors: 0,
                durationMs: elapsed(),
                details: { ...result, dryRun }
            };
        } catch (error) {
            // No row was written: the previous snapshot stays in force (D-2).
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('Public stats snapshot failed, the previous snapshot stays in force', {
                error: errorMessage
            });
            return {
                success: false,
                message: `Public stats snapshot failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: elapsed(),
                details: { error: errorMessage }
            };
        }
    }
};
