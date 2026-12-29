/**
 * mail-delivery-event-retention cron (HOS-3783, AC-F7b-1.11): manifest entry, dry run,
 * the batched purge of only the old notices, the abort stops, and that nothing else —
 * `email_outbox`, the bounced rows of `notification_log` — is ever touched.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mocks } = vi.hoisted(() => ({
    mocks: {
        purgeOlderThan: vi.fn(),
        countOlderThan: vi.fn(),
        record: vi.fn()
    }
}));

vi.mock('@repo/db', async () => {
    // The global setup's inventory keeps every other export; the job only ever
    // touches the delivery-notice model here — any other touch (email_outbox,
    // notification_log) would crash instead of passing.
    const { createDbMock } = await import('../helpers/mocks/db-mock');
    return { ...createDbMock(), mailDeliveryEventModel: mocks };
});

import { mailDeliveryEventRetentionJob } from '../../src/cron/jobs/mail-delivery-event-retention.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';

const STARTED_AT = new Date('2026-12-01T07:40:00.000Z');
const CUTOFF = new Date('2026-06-04T07:40:00.000Z');

function makeContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: STARTED_AT,
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

describe('mailDeliveryEventRetentionJob', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.countOlderThan.mockResolvedValue(0);
    });

    it('is in the manifest and the registry with the same schedule, in a file named after it', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'mail-delivery-event-retention');

        expect(mailDeliveryEventRetentionJob.name).toBe('mail-delivery-event-retention');
        expect(entry?.schedule).toBe(mailDeliveryEventRetentionJob.schedule);
        expect(entry?.schedule).toBe('40 4 * * *');
        expect(cronJobs).toContain(mailDeliveryEventRetentionJob);
        expect(mailDeliveryEventRetentionJob.enabled).toBe(true);
        expect(
            existsSync(
                resolve(__dirname, '../../src/cron/jobs/mail-delivery-event-retention.job.ts')
            )
        ).toBe(true);
    });

    it('a dry run reports what it would delete and deletes nothing', async () => {
        // Arrange
        const ctx = makeContext({ dryRun: true });
        mocks.countOlderThan.mockResolvedValue(42);

        // Act
        const result = await mailDeliveryEventRetentionJob.handler(ctx);

        // Assert
        expect(mocks.countOlderThan).toHaveBeenCalledWith({
            before: CUTOFF
        });
        expect(mocks.purgeOlderThan).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(result.details).toMatchObject({ dryRun: true, wouldDelete: 42, deleted: 0 });
        expect(result.message).toContain('would delete 42');
    });

    it('purges in 1000-row batches until one comes back short', async () => {
        // Arrange: two full batches and a short one.
        mocks.purgeOlderThan
            .mockResolvedValueOnce(1000)
            .mockResolvedValueOnce(1000)
            .mockResolvedValueOnce(370);

        // Act
        const result = await mailDeliveryEventRetentionJob.handler(makeContext());

        // Assert
        expect(mocks.purgeOlderThan).toHaveBeenCalledTimes(3);
        expect(mocks.purgeOlderThan).toHaveBeenNthCalledWith(1, { before: CUTOFF, limit: 1000 });
        expect(result.success).toBe(true);
        expect(result.processed).toBe(2370);
        expect(result.details).toMatchObject({
            cutoff: CUTOFF.toISOString(),
            deleted: 2370,
            stoppedEarly: false
        });
    });

    it('stops at the deadline between statements and reports it', async () => {
        // Arrange
        mocks.purgeOlderThan.mockResolvedValue(1000);

        // Act
        const result = await mailDeliveryEventRetentionJob.handler(
            makeContext({ deadlineAt: new Date(STARTED_AT.getTime() - 1000) })
        );

        // Assert
        expect(mocks.purgeOlderThan).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(result.details).toMatchObject({ stoppedEarly: true, deleted: 0 });
    });

    it('stops at the abort signal between statements', async () => {
        // Arrange
        const controller = new AbortController();
        controller.abort();
        mocks.purgeOlderThan.mockResolvedValue(1000);

        // Act
        const result = await mailDeliveryEventRetentionJob.handler(
            makeContext({ signal: controller.signal })
        );

        // Assert
        expect(mocks.purgeOlderThan).not.toHaveBeenCalled();
        expect(result.details).toMatchObject({ stoppedEarly: true });
    });

    it('reports a failed batch without deleting anything else', async () => {
        // Arrange
        mocks.purgeOlderThan.mockRejectedValue(new Error('connection refused'));

        // Act
        const result = await mailDeliveryEventRetentionJob.handler(makeContext());

        // Assert
        expect(result.success).toBe(false);
        expect(result.processed).toBe(0);
        expect(result.errors).toBe(1);
        expect(result.message).toContain('Mail delivery event retention failed');
        expect(mocks.purgeOlderThan).toHaveBeenCalledTimes(1);
    });
});
