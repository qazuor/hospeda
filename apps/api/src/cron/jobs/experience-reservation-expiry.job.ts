/**
 * Departure reservation expiry job (HOS-1040). Every 15 minutes, moves every
 * unanswered request past its deadline to EXPIRED and mails the traveller once
 * per row moved: the conditional UPDATE makes a second run move nothing.
 *
 * @module cron/jobs/experience-reservation-expiry
 */

import { ExperienceReservationService } from '@repo/service-core';
import { notifyExperienceReservation } from '../../lib/experience-reservation-notifications.js';
import type { CronJobDefinition } from '../types.js';

/** Expiry sweep of unanswered departure reservation requests. */
export const experienceReservationExpiryJob: CronJobDefinition = {
    name: 'experience-reservation-expiry',
    description: 'Expire REQUESTED departure reservations whose answer window has run out',
    schedule: '*/15 * * * *',
    enabled: true,
    timeoutMs: 120_000,

    handler: async ({ logger, startedAt, dryRun }) => {
        const done = (processed: number, message: string, error?: string) => ({
            success: error === undefined,
            message,
            processed,
            errors: error === undefined ? 0 : 1,
            durationMs: Date.now() - startedAt.getTime(),
            details: error === undefined ? { dryRun } : { error }
        });
        if (dryRun) return done(0, 'Dry run - no reservations expired');
        try {
            const { data, error } = await new ExperienceReservationService().expireOverdue();
            if (error) throw new Error(error.message);
            for (const record of data.expired) {
                await notifyExperienceReservation({ kind: 'expired', record });
            }
            return done(data.expired.length, `Expired ${data.expired.length} reservations`);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('experience-reservation-expiry failed', { error: message });
            return done(0, `experience-reservation-expiry failed: ${message}`, message);
        }
    }
};
