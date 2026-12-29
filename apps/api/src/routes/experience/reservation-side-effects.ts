import { getRevalidationService } from '@repo/service-core';
import { apiLogger } from '../../utils/logger';

/** Purges the experience's public pages after its confirmed seats changed. */
export function revalidateExperienceSeats({
    experienceId
}: {
    readonly experienceId: string;
}): void {
    try {
        getRevalidationService()?.scheduleRevalidation({
            entityType: 'experience',
            id: experienceId
        });
    } catch (error) {
        apiLogger.warn({ error, experienceId }, 'Reservation cache revalidation scheduling failed');
    }
}
