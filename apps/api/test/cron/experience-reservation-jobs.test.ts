import { ExperienceReservationService } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { experienceReservationExpiryJob } from '../../src/cron/jobs/experience-reservation-expiry.job';
import { experienceReservationRetentionJob } from '../../src/cron/jobs/experience-reservation-retention.job';
import type { CronJobContext } from '../../src/cron/types';

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock('../../src/lib/experience-reservation-notifications.js', () => ({
    notifyExperienceReservation: notify
}));

const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date(),
    dryRun: false
} as unknown as CronJobContext;

describe('departure reservation crons', () => {
    it('mails once per expired request', async () => {
        const record = { reservation: { id: 'r1' } };
        vi.spyOn(ExperienceReservationService.prototype, 'expireOverdue').mockResolvedValue({
            data: { expired: [record] }
        } as unknown as Awaited<ReturnType<ExperienceReservationService['expireOverdue']>>);

        const result = await experienceReservationExpiryJob.handler(ctx);

        expect(result).toMatchObject({ success: true, processed: 1 });
        expect(notify).toHaveBeenCalledWith({ kind: 'expired', record });
    });

    it('reports how many rows it anonymized, and nothing on a dry run', async () => {
        const spy = vi
            .spyOn(ExperienceReservationService.prototype, 'anonymizeOverdue')
            .mockResolvedValue({ data: { anonymized: 3 } });

        const dry = await experienceReservationRetentionJob.handler({ ...ctx, dryRun: true });
        const real = await experienceReservationRetentionJob.handler(ctx);

        expect(dry.processed).toBe(0);
        expect(real.processed).toBe(3);
        expect(spy).toHaveBeenCalledTimes(1);
    });
});
