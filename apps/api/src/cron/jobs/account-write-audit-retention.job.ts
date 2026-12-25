/**
 * Account write audit retention job (HOS-354 OQ-2).
 *
 * Deletes the `account.write` rows of `audit_log_entries` older than 12 months and
 * nothing of any other family. A dry run only counts. The run's abort signal and
 * deadline stop the batch loop between statements; the rows left go on the next run.
 *
 * Schedule: daily at 4:50 Buenos Aires time, inside the off-peak maintenance band.
 *
 * @module cron/jobs/account-write-audit-retention
 */

import { apiLogger } from '../../utils/logger.js';
import type { CronJobDefinition } from '../types.js';

/** Job definition. */
export const accountWriteAuditRetentionJob: CronJobDefinition = {
    name: 'account-write-audit-retention',
    description: 'Delete account write audit rows older than 12 months (HOS-354)',
    schedule: '50 4 * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal, deadlineAt } = ctx;

        try {
            // Lazy import keeps the DB singleton out of module top-level (Vitest
            // fork contamination, same as ai-listing-questions-retention).
            const { ACCOUNT_WRITE_RETENTION_MONTHS, AccountWriteAuditService } = await import(
                '@repo/service-core'
            );
            const service = new AccountWriteAuditService({ logger: apiLogger });
            // The signal and the deadline stop the batch loop between statements,
            // so a timed-out run never keeps deleting in the background.
            const { cutoff, deleted, wouldDelete, stoppedEarly } = await service.purgeExpired({
                now: startedAt,
                dryRun,
                ...(signal ? { signal } : {}),
                ...(deadlineAt ? { deadlineAt } : {})
            });
            const details = {
                dryRun,
                cutoff: cutoff.toISOString(),
                retentionMonths: ACCOUNT_WRITE_RETENTION_MONTHS,
                deleted,
                wouldDelete,
                stoppedEarly
            };

            logger.info('Account write audit retention completed', details);

            return {
                success: true,
                message: dryRun
                    ? `Dry run - would delete ${wouldDelete} account write rows older than ${ACCOUNT_WRITE_RETENTION_MONTHS} months`
                    : `Deleted ${deleted} account write rows older than ${ACCOUNT_WRITE_RETENTION_MONTHS} months`,
                processed: deleted,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('Account write audit retention failed', { error: errorMessage });
            return {
                success: false,
                message: `Account write audit retention failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
