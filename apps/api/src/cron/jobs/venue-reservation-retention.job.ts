/**
 * Venue reservation retention job (HOS-2275, spec 6.6 and OQ-3).
 *
 * Daily. Anonymizes the personal data of a reservation (the guest's name,
 * phone and note) 90 days after its SERVICE date, and stamps `anonymized_at`.
 * The row stays, so counts and statistics survive; only the person goes. The
 * internal no-show counter of a guest at a venue is lost with it, by design.
 *
 * Idempotent: an already anonymized row is not matched again.
 *
 * It is its own job on purpose. HOS-2274 (the guest list) runs its own
 * retention; there is no shared retention module to keep this one simple.
 *
 * @module cron/jobs/venue-reservation-retention
 */

import { VenueReservationService } from '@repo/service-core';
import type { CronJobDefinition } from '../types.js';

/** Daily anonymization of old reservations. */
export const venueReservationRetentionJob: CronJobDefinition = {
    name: 'venue-reservation-retention',
    description: 'Anonymize name, phone and note of venue reservations 90 days after their date',
    schedule: '30 4 * * *', // Daily at 4:30 Buenos Aires time
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        if (dryRun) {
            logger.info('Dry run mode - skipping venue reservation retention');
            return {
                success: true,
                message: 'Dry run - no reservations anonymized',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }

        try {
            const { data, error } = await new VenueReservationService().anonymizeOverdue();
            if (error) throw new Error(error.message);

            const durationMs = Date.now() - startedAt.getTime();
            logger.info('Venue reservation retention completed', {
                anonymized: data.anonymized,
                cutoffDate: data.cutoffDate,
                durationMs
            });
            return {
                success: true,
                message: `Anonymized ${data.anonymized} venue reservations`,
                processed: data.anonymized,
                errors: 0,
                durationMs,
                details: { anonymized: data.anonymized, cutoffDate: data.cutoffDate }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Venue reservation retention failed', { error: message });
            return {
                success: false,
                message: `Venue reservation retention failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: message }
            };
        }
    }
};
