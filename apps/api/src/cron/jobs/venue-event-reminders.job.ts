/**
 * Venue event reminders cron job (HOS-2267, spec 6.2).
 *
 * Hourly at minute 5. Queues in the common outbox the reminder of every
 * "Avisame" subscription that is due: one mail per (user, event, date), sent at
 * 18:00 the day before for events that start before 15:00 and at 12:00 the same
 * day otherwise, never with less than 2 hours of lead time.
 *
 * No lock of its own: the outbox `dedup_key` makes a double run harmless, like
 * `alerts-digest` and `trial-machine-expiry`. The algorithm lives in
 * `utils/venue-notifications/venue-event-reminders.ts`.
 *
 * @module cron/jobs/venue-event-reminders
 */

import { env } from '../../utils/env.js';
import { apiLogger } from '../../utils/logger.js';
import { runVenueEventReminders } from '../../utils/venue-notifications/venue-event-reminders.js';
import { createDefaultVenueEventReminderPorts } from '../../utils/venue-notifications/venue-event-reminders.ports.js';
import type { CronJobDefinition } from '../types.js';

/** Hourly reminder dispatch for venue event subscriptions. */
export const venueEventRemindersJob: CronJobDefinition = {
    name: 'venue-event-reminders',
    description: 'Queue the "Avisame" reminder mail of venue events (HOS-2267)',
    schedule: '5 * * * *',
    enabled: true,
    timeoutMs: 300_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        const elapsed = () => Date.now() - startedAt.getTime();

        if (!env.HOSPEDA_EMAIL_API_KEY) {
            logger.warn(
                'HOSPEDA_EMAIL_API_KEY not configured - skipping venue-event-reminders dispatch'
            );
            return {
                success: true,
                message: 'Skipped - email not configured',
                processed: 0,
                errors: 0,
                durationMs: elapsed()
            };
        }

        if (dryRun) {
            logger.info('Dry run - skipping venue-event-reminders dispatch');
            return {
                success: true,
                message: 'Dry run - no reminders queued',
                processed: 0,
                errors: 0,
                durationMs: elapsed(),
                details: { dryRun: true }
            };
        }

        try {
            const result = await runVenueEventReminders({
                now: startedAt,
                ports: createDefaultVenueEventReminderPorts()
            });
            logger.info('venue-event-reminders completed', { ...result });
            return {
                success: true,
                message: `Queued ${result.processed} reminder(s), ${result.skippedNoGate} without gate, ${result.skippedOptOut} opted out, ${result.errors} error(s)`,
                processed: result.processed,
                errors: result.errors,
                durationMs: elapsed(),
                details: { ...result }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            apiLogger.error({ err: message }, 'venue-event-reminders failed');
            logger.error('venue-event-reminders failed', { error: message }, { capture: true });
            return {
                success: false,
                message: `Failed to queue venue event reminders: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: elapsed(),
                details: { error: message }
            };
        }
    }
};
