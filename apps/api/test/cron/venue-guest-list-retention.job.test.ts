/**
 * venue-guest-list-retention cron (HOS-2274): manifest registration, dry run, the
 * anonymization call with the run's reference instant, and failure reporting. The
 * selection rule is covered in `test/services/venue-guest-list-retention.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mockAnonymize } = vi.hoisted(() => ({ mockAnonymize: vi.fn() }));

vi.mock('../../src/services/venue-guest-list-retention.js', () => ({
    anonymizeExpiredGuestListEntries: mockAnonymize
}));

import { venueGuestListRetentionJob } from '../../src/cron/jobs/venue-guest-list-retention.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';

function makeContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date('2026-12-19T07:20:00.000Z'),
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

describe('venueGuestListRetentionJob', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is in the manifest and in the registry with the same schedule', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === venueGuestListRetentionJob.name);
        expect(entry?.schedule).toBe(venueGuestListRetentionJob.schedule);
        expect(cronJobs).toContain(venueGuestListRetentionJob);
        expect(venueGuestListRetentionJob.enabled).toBe(true);
    });

    it('anonymizes nothing on a dry run', async () => {
        const result = await venueGuestListRetentionJob.handler(makeContext({ dryRun: true }));

        expect(result.success).toBe(true);
        expect(mockAnonymize).not.toHaveBeenCalled();
    });

    it('anonymizes with the run instant and reports the count', async () => {
        const ctx = makeContext();
        mockAnonymize.mockResolvedValue({ anonymized: 4, batches: 1, cutoffDate: '2026-09-20' });

        const result = await venueGuestListRetentionJob.handler(ctx);

        expect(mockAnonymize).toHaveBeenCalledWith({ now: ctx.startedAt });
        expect(result).toMatchObject({ success: true, processed: 4, errors: 0 });
        expect(ctx.logger.info).toHaveBeenCalledWith(
            'Guest list anonymization completed',
            expect.objectContaining({ anonymized: 4 })
        );
    });

    it('reports a failure instead of throwing', async () => {
        mockAnonymize.mockRejectedValue(new Error('db down'));

        const result = await venueGuestListRetentionJob.handler(makeContext());

        expect(result).toMatchObject({ success: false, errors: 1 });
    });
});
