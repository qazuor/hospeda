/**
 * Departure reservation retention job (HOS-1040). Daily, blanks the traveller's
 * name, phone and note 90 days after the departure date. Counts stay.
 *
 * @module cron/jobs/experience-reservation-retention
 */

import { ExperienceReservationService } from '@repo/service-core';
import type { CronJobDefinition } from '../types.js';

/** Anonymization of old departure reservations. */
export const experienceReservationRetentionJob: CronJobDefinition = {
    name: 'experience-reservation-retention',
    description: 'Anonymize departure reservations 90 days after the departure',
    schedule: '40 4 * * *',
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
        if (dryRun) return done(0, 'Dry run - nothing anonymized');
        try {
            const { data, error } = await new ExperienceReservationService().anonymizeOverdue();
            if (error) throw new Error(error.message);
            return done(data.anonymized, `Anonymized ${data.anonymized} reservations`);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error('experience-reservation-retention failed', { error: message });
            return done(0, `experience-reservation-retention failed: ${message}`, message);
        }
    }
};
