/**
 * Admin change register retention job (HOS-3789).
 *
 * Deletes the `admin.mutation` rows of `audit_log_entries` older than 12 months and
 * nothing of any other family. A dry run only counts. The run's abort signal and
 * deadline stop the batch loop between statements; the rows left go on the next run.
 *
 * Schedule: daily at 4:40 Buenos Aires time, inside the off-peak maintenance band.
 *
 * @module cron/jobs/admin-mutation-audit-retention
 */

import { apiLogger } from '../../utils/logger.js';
import type { CronJobDefinition } from '../types.js';

/** Job definition. */
export const adminMutationAuditRetentionJob: CronJobDefinition = {
    name: 'admin-mutation-audit-retention',
    description: 'Delete admin.mutation audit rows older than 12 months (HOS-3789)',
    schedule: '40 4 * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal, deadlineAt } = ctx;

        try {
            // Lazy import keeps the DB singleton out of module top-level (Vitest
            // fork contamination, same as ai-listing-questions-retention).
            const { ADMIN_MUTATION_RETENTION_MONTHS, AuditLogEntryService } = await import(
                '@repo/service-core'
            );
            const service = new AuditLogEntryService({ logger: apiLogger });
            // The signal and the deadline stop the batch loop between statements,
            // so a timed-out run never keeps deleting in the background.
            const { cutoff, deleted, wouldDelete, stoppedEarly } =
                await service.purgeAdminMutations({
                    now: startedAt,
                    dryRun,
                    ...(signal ? { signal } : {}),
                    ...(deadlineAt ? { deadlineAt } : {})
                });
            const details = {
                dryRun,
                cutoff: cutoff.toISOString(),
                retentionMonths: ADMIN_MUTATION_RETENTION_MONTHS,
                deleted,
                wouldDelete,
                stoppedEarly
            };

            logger.info('Admin change audit retention completed', details);

            return {
                success: true,
                message: dryRun
                    ? `Dry run - would delete ${wouldDelete} admin change rows older than ${ADMIN_MUTATION_RETENTION_MONTHS} months`
                    : `Deleted ${deleted} admin change rows older than ${ADMIN_MUTATION_RETENTION_MONTHS} months`,
                processed: deleted,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('Admin change audit retention failed', { error: errorMessage });
            return {
                success: false,
                message: `Admin change audit retention failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
