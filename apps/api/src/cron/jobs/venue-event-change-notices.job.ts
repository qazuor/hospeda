/**
 * Venue event change notices cron job (HOS-2269, spec 6.4).
 *
 * Every five minutes. Announces to the "Avisame" subscribers of an event that it
 * moved, was suspended or was resumed: one mail per subscriber through the common
 * outbox, after a 15 minute silence window (edits made in a row join in one
 * notice) and, for date and time changes only, a 2 hour cooldown per event.
 *
 * No advisory lock of its own: every event runs in its own transaction with
 * `FOR UPDATE SKIP LOCKED`, and the outbox `dedup_key` makes a second run
 * harmless. The algorithm lives in
 * `utils/venue-notifications/venue-event-change-notices.ts`.
 *
 * @module cron/jobs/venue-event-change-notices
 */

import { env } from '../../utils/env.js';
import { apiLogger } from '../../utils/logger.js';
import { runVenueEventChangeNotices } from '../../utils/venue-notifications/venue-event-change-notices.js';
import { createDefaultVenueEventChangeNoticePorts } from '../../utils/venue-notifications/venue-event-change-notices.ports.js';
import type { CronJobDefinition } from '../types.js';

/** Five-minute dispatch of the change and suspension notices of venue events. */
export const venueEventChangeNoticesJob: CronJobDefinition = {
    name: 'venue-event-change-notices',
    description:
        'Queue the change, suspension and resumption notice of venue events for their "Avisame" subscribers (HOS-2269)',
    schedule: '*/5 * * * *',
    enabled: true,
    timeoutMs: 240_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        const elapsed = () => Date.now() - startedAt.getTime();

        if (!env.HOSPEDA_EMAIL_API_KEY) {
            logger.warn(
                'HOSPEDA_EMAIL_API_KEY not configured - skipping venue-event-change-notices dispatch'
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
            logger.info('Dry run - skipping venue-event-change-notices dispatch');
            return {
                success: true,
                message: 'Dry run - no notices queued',
                processed: 0,
                errors: 0,
                durationMs: elapsed(),
                details: { dryRun: true }
            };
        }

        try {
            const result = await runVenueEventChangeNotices({
                now: startedAt,
                ports: createDefaultVenueEventChangeNoticePorts()
            });
            logger.info('venue-event-change-notices completed', { ...result });
            return {
                success: true,
                message: `Queued ${result.enqueued} notice(s) for ${result.notified} event(s), ${result.noGate} without gate, ${result.coolingDown} cooling down, ${result.errors} error(s)`,
                processed: result.enqueued,
                errors: result.errors,
                durationMs: elapsed(),
                details: { ...result }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            apiLogger.error({ err: message }, 'venue-event-change-notices failed');
            logger.error(
                'venue-event-change-notices failed',
                { error: message },
                { capture: true }
            );
            return {
                success: false,
                message: `Failed to queue venue event change notices: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: elapsed(),
                details: { error: message }
            };
        }
    }
};
