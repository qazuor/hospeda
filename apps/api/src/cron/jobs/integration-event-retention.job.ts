import { deleteExpiredIntegrationEvents } from '@repo/service-core';
import { getClock } from '../../utils/clock.js';
import type { CronJobDefinition } from '../types.js';

/**
 * Daily retention of outbound integration events (HOS-2780 spec 7.12, AC-23): deletes
 * events emitted more than 400 days ago whose deliveries are all `delivered` or `dead`
 * (their deliveries go by FK cascade). The service sets the transaction-local flag
 * `app.integration_retention = 'on'`, the only way past the append-only trigger.
 */
export const integrationEventRetentionJob: CronJobDefinition = {
    name: 'integration-event-retention',
    description:
        'Delete integration_event rows older than 400 days whose deliveries are all delivered or dead (deliveries cascade).',
    schedule: '50 3 * * *',
    enabled: true,
    timeoutMs: 300_000,
    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        if (dryRun) {
            logger.info('Dry run mode - skipping integration event retention');
            return {
                success: true,
                message: 'Dry run',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }
        try {
            const { deleted, cutoff } = await deleteExpiredIntegrationEvents({
                now: getClock().clock.now()
            });
            return {
                success: true,
                message: `Deleted ${deleted} integration events`,
                processed: deleted,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { cutoff: cutoff.toISOString() }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Integration event retention failed', { error: message });
            return {
                success: false,
                message: `Integration event retention failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: {}
            };
        }
    }
};
