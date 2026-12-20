/**
 * Venue Guest List Retention Job (HOS-2274)
 *
 * Anonymizes the guest-list entries whose occurrence date is more than 90 days
 * behind: the guest's name is overwritten and `anonymized_at` is set. See
 * `services/venue-guest-list-retention.ts` for the exact scope.
 *
 * Schedule: daily at 4:20 Buenos Aires time, inside the off-peak maintenance
 * band, right after its sibling `venue-events-past-cleanup` (4:15).
 *
 * @module cron/jobs/venue-guest-list-retention
 */

import type { CronJobDefinition } from '../types.js';

/** Job definition. */
export const venueGuestListRetentionJob: CronJobDefinition = {
    name: 'venue-guest-list-retention',
    description:
        'Anonymize venue guest-list entries whose occurrence date is more than 90 days behind (HOS-2274)',
    schedule: '20 4 * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        if (dryRun) {
            logger.info('Dry run mode - skipping guest list anonymization');
            return {
                success: true,
                message: 'Dry run - no entries anonymized',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }

        try {
            // Lazy import keeps the DB singleton out of module top-level (same
            // reason as the sibling retention jobs).
            const { anonymizeExpiredGuestListEntries } = await import(
                '../../services/venue-guest-list-retention.js'
            );
            const { anonymized, batches, cutoffDate } = await anonymizeExpiredGuestListEntries({
                now: startedAt
            });

            logger.info('Guest list anonymization completed', { anonymized, batches, cutoffDate });

            return {
                success: true,
                message: `Anonymized ${anonymized} guest list entries`,
                processed: anonymized,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { anonymized, batches, cutoffDate }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('Guest list anonymization failed', { error: errorMessage });
            return {
                success: false,
                message: `Guest list anonymization failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
