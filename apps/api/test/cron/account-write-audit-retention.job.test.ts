/**
 * account-write-audit-retention cron (HOS-354 OQ-2): manifest entry, dry run, the purge
 * call with the run's instant, and failure reporting. The scope and the batches are
 * tested in the AccountWriteAuditService unit tests.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mockPurge } = vi.hoisted(() => ({ mockPurge: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    AccountWriteAuditService: class {
        purgeExpired = mockPurge;
    }
}));

import { accountWriteAuditRetentionJob } from '../../src/cron/jobs/account-write-audit-retention.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';

const CUTOFF = new Date('2025-11-18T07:20:00.000Z');

function makeContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date('2026-11-18T07:20:00.000Z'),
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

describe('accountWriteAuditRetentionJob', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is in the manifest and the registry with the same schedule, in a file named after it', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'account-write-audit-retention');

        expect(accountWriteAuditRetentionJob.name).toBe('account-write-audit-retention');
        expect(entry?.schedule).toBe(accountWriteAuditRetentionJob.schedule);
        expect(entry?.category).toBe('system');
        expect(cronJobs).toContain(accountWriteAuditRetentionJob);
        expect(accountWriteAuditRetentionJob.enabled).toBe(true);
        expect(
            existsSync(
                resolve(__dirname, '../../src/cron/jobs/account-write-audit-retention.job.ts')
            )
        ).toBe(true);
    });

    it('a dry run reports what it would delete and deletes nothing', async () => {
        // Arrange
        const ctx = makeContext({ dryRun: true });
        mockPurge.mockResolvedValue({ cutoff: CUTOFF, deleted: 0, wouldDelete: 42 });

        // Act
        const result = await accountWriteAuditRetentionJob.handler(ctx);

        // Assert
        expect(mockPurge).toHaveBeenCalledWith({ now: ctx.startedAt, dryRun: true });
        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(result.details).toMatchObject({ dryRun: true, wouldDelete: 42, deleted: 0 });
        expect(result.message).toContain('would delete 42');
    });

    it('purges with the run instant and reports the count', async () => {
        // Arrange
        const ctx = makeContext();
        mockPurge.mockResolvedValue({ cutoff: CUTOFF, deleted: 9, wouldDelete: 0 });

        // Act
        const result = await accountWriteAuditRetentionJob.handler(ctx);

        // Assert
        expect(mockPurge).toHaveBeenCalledWith({ now: ctx.startedAt, dryRun: false });
        expect(result.success).toBe(true);
        expect(result.processed).toBe(9);
        expect(result.details).toMatchObject({
            cutoff: CUTOFF.toISOString(),
            retentionMonths: 12
        });
    });

    it('hands the run signal and deadline to the purge, and reports an early stop', async () => {
        // Arrange
        const controller = new AbortController();
        const deadlineAt = new Date('2026-11-18T07:22:00.000Z');
        const ctx = makeContext({ signal: controller.signal, deadlineAt });
        mockPurge.mockResolvedValue({
            cutoff: CUTOFF,
            deleted: 1000,
            wouldDelete: 0,
            stoppedEarly: true
        });

        // Act
        const result = await accountWriteAuditRetentionJob.handler(ctx);

        // Assert
        expect(mockPurge).toHaveBeenCalledWith({
            now: ctx.startedAt,
            dryRun: false,
            signal: controller.signal,
            deadlineAt
        });
        expect(result.details).toMatchObject({ stoppedEarly: true });
    });

    it('reports a failure instead of throwing', async () => {
        mockPurge.mockRejectedValue(new Error('db down'));

        const result = await accountWriteAuditRetentionJob.handler(makeContext());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
    });
});
