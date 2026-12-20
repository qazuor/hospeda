/**
 * Venue reservation expiry job (HOS-2275, spec 6.6).
 *
 * Every 15 minutes. Moves every `REQUESTED` reservation whose `expires_at`
 * (`min(requested_at + 24h, arrival - 1h)`) has passed to `EXPIRED`, which
 * releases the people it held, and emails the guest ONCE per row it moved.
 *
 * Idempotent: the service's single `UPDATE ... WHERE status = 'REQUESTED'`
 * matches a row only the first time, so a second or concurrent run moves
 * nothing and sends nothing. A row an owner accepted a moment earlier is not
 * `REQUESTED` any more and is left alone.
 *
 * Expiry has no consequence for the guest, and the email says so.
 *
 * @module cron/jobs/venue-reservation-expiry
 */

import { VenueReservationService } from '@repo/service-core';
import { notifyReservationExpired } from '../../lib/venue-reservation-notifications.js';
import type { CronJobDefinition } from '../types.js';

/** Expiry sweep of unanswered reservation requests. */
export const venueReservationExpiryJob: CronJobDefinition = {
    name: 'venue-reservation-expiry',
    description: 'Expire REQUESTED venue reservations whose answer window has run out',
    schedule: '*/15 * * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        if (dryRun) {
            logger.info('Dry run mode - skipping venue reservation expiry');
            return {
                success: true,
                message: 'Dry run - no reservations expired',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }

        try {
            const { data, error } = await new VenueReservationService().expireOverdue();
            if (error) throw new Error(error.message);

            for (const row of data.expired) {
                await notifyReservationExpired(row);
            }

            const durationMs = Date.now() - startedAt.getTime();
            logger.info('Venue reservation expiry completed', {
                expired: data.expired.length,
                durationMs
            });
            return {
                success: true,
                message: `Expired ${data.expired.length} venue reservations`,
                processed: data.expired.length,
                errors: 0,
                durationMs,
                details: { expired: data.expired.length }
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('Venue reservation expiry failed', { error: message });
            return {
                success: false,
                message: `Venue reservation expiry failed: ${message}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: message }
            };
        }
    }
};
