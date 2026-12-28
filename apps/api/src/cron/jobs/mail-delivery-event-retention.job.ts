/**
 * Mail delivery event retention job (HOS-3783, AC-F7b-1.11).
 *
 * Deletes the `mail_delivery_event` rows received more than 180 days ago and
 * nothing else. `email_outbox` is NEVER touched: its unique `dedup_key` is what
 * keeps the same notice from being sent twice, and deleting old rows would open
 * that door again. A dry run only counts. The run's abort signal and deadline
 * stop the batch loop between statements; the rows left go on the next run.
 *
 * The bounce rows of `notification_log` that keep a closed account's address
 * suppressed live in another table and are not touched either.
 *
 * Schedule: daily at 4:40 Buenos Aires time, inside the off-peak maintenance
 * band, ten minutes before `account-write-audit-retention`.
 *
 * @module cron/jobs/mail-delivery-event-retention
 */

import type { CronJobDefinition } from '../types.js';

/** Days a delivery notice stays. */
const MAIL_DELIVERY_EVENT_RETENTION_DAYS = 180;

/** Rows deleted per statement. */
const MAIL_DELIVERY_EVENT_PURGE_BATCH_SIZE = 1000;

/** Job definition. */
export const mailDeliveryEventRetentionJob: CronJobDefinition = {
    name: 'mail-delivery-event-retention',
    description: 'Delete delivery notices older than 180 days (HOS-3783)',
    schedule: '40 4 * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun, signal, deadlineAt } = ctx;

        try {
            // Lazy import keeps the DB singleton out of module top-level (Vitest
            // fork contamination, same as ai-listing-questions-retention).
            const { mailDeliveryEventModel } = await import('@repo/db');
            const cutoff = new Date(startedAt.getTime());
            cutoff.setUTCDate(cutoff.getUTCDate() - MAIL_DELIVERY_EVENT_RETENTION_DAYS);

            if (dryRun) {
                const wouldDelete = await mailDeliveryEventModel.countOlderThan({
                    before: cutoff
                });
                logger.info('Mail delivery event retention dry run completed', {
                    dryRun,
                    cutoff: cutoff.toISOString(),
                    wouldDelete
                });
                return {
                    success: true,
                    message: `Dry run - would delete ${wouldDelete} delivery notices older than ${MAIL_DELIVERY_EVENT_RETENTION_DAYS} days`,
                    processed: 0,
                    errors: 0,
                    durationMs: Date.now() - startedAt.getTime(),
                    details: {
                        dryRun,
                        cutoff: cutoff.toISOString(),
                        deleted: 0,
                        wouldDelete,
                        stoppedEarly: false
                    }
                };
            }

            // The signal and the deadline stop the batch loop between statements,
            // so a timed-out run never keeps deleting in the background.
            let deleted = 0;
            let stoppedEarly = false;
            for (;;) {
                if (signal?.aborted || (deadlineAt && Date.now() >= deadlineAt.getTime())) {
                    stoppedEarly = true;
                    break;
                }
                const batch = await mailDeliveryEventModel.purgeOlderThan({
                    before: cutoff,
                    limit: MAIL_DELIVERY_EVENT_PURGE_BATCH_SIZE
                });
                deleted += batch;
                if (batch < MAIL_DELIVERY_EVENT_PURGE_BATCH_SIZE) break;
            }

            logger.info('Mail delivery event retention completed', {
                dryRun,
                cutoff: cutoff.toISOString(),
                deleted,
                stoppedEarly
            });

            return {
                success: true,
                message: `Deleted ${deleted} delivery notices older than ${MAIL_DELIVERY_EVENT_RETENTION_DAYS} days`,
                processed: deleted,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: {
                    dryRun,
                    cutoff: cutoff.toISOString(),
                    deleted,
                    wouldDelete: 0,
                    stoppedEarly
                }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('Mail delivery event retention failed', { error: errorMessage });
            return {
                success: false,
                message: `Mail delivery event retention failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
