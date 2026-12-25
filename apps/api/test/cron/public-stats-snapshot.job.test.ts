/**
 * public-stats-snapshot cron (HOS-3217): manifest entry, schedule before the
 * interaction purge, Umami not configured, dry run, success, and the failure rule
 * (nothing written, run reported failed).
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mockGenerate, mockEnv } = vi.hoisted(() => ({
    mockGenerate: vi.fn(),
    mockEnv: {
        NODE_ENV: 'development' as string,
        HOSPEDA_UMAMI_URL: 'https://umami.test' as string | undefined,
        HOSPEDA_UMAMI_WEBSITE_ID_WEB: '07b2a9cf-a599-4632-8fae-09ba4988a2e3' as string | undefined,
        HOSPEDA_UMAMI_API_KEY: 'umami_key' as string | undefined
    }
}));

vi.mock('../../src/utils/env.js', () => ({ env: mockEnv }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    PublicStatsService: class {
        generateSnapshot = mockGenerate;
    },
    createPublicStatsDbPort: () => ({ readMetrics: vi.fn() })
}));

import { publicStatsSnapshotJob } from '../../src/cron/jobs/public-stats-snapshot.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';

function makeContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date('2026-12-24T05:50:00.000Z'),
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

describe('publicStatsSnapshotJob', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockEnv.NODE_ENV = 'development';
        mockEnv.HOSPEDA_UMAMI_URL = 'https://umami.test';
        mockEnv.HOSPEDA_UMAMI_WEBSITE_ID_WEB = '07b2a9cf-a599-4632-8fae-09ba4988a2e3';
        mockEnv.HOSPEDA_UMAMI_API_KEY = 'umami_key';
    });

    it('is in the manifest and the registry, in a file named after it, at 02:50 before the 03:30 purge', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'public-stats-snapshot');
        const purge = CRON_SCHEDULES.find((job) => job.name === 'entity-views-purge');
        expect(publicStatsSnapshotJob.name).toBe('public-stats-snapshot');
        expect(entry?.schedule).toBe('50 2 * * *');
        expect(entry?.schedule).toBe(publicStatsSnapshotJob.schedule);
        expect(purge?.schedule).toBe('30 3 * * *');
        expect(entry?.category).toBe('system');
        expect(cronJobs).toContain(publicStatsSnapshotJob);
        expect(publicStatsSnapshotJob.timeoutMs).toBe(600_000);
        expect(
            existsSync(resolve(__dirname, '../../src/cron/jobs/public-stats-snapshot.job.ts'))
        ).toBe(true);
    });

    it('shows the admin a Spanish display name with its accents', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'public-stats-snapshot');
        expect(entry?.displayName).toBe('Snapshot de estadísticas públicas');
    });

    it('writes and reports the rows on success', async () => {
        mockGenerate.mockResolvedValueOnce({
            snapshotDate: '2026-12-23',
            rowsComposed: 28,
            rowsWritten: 28,
            rowsPurged: 3,
            degradedScopes: []
        });
        const result = await publicStatsSnapshotJob.handler(makeContext());
        expect(result.success).toBe(true);
        expect(result.processed).toBe(28);
        expect(mockGenerate).toHaveBeenCalledWith(
            expect.objectContaining({ dryRun: false, now: new Date('2026-12-24T05:50:00.000Z') })
        );
    });

    it('passes the run signal to the service and is not exclusive (reserved for MP callers)', async () => {
        mockGenerate.mockResolvedValueOnce({
            snapshotDate: '2026-12-23',
            rowsComposed: 28,
            rowsWritten: 28,
            rowsPurged: 0,
            degradedScopes: []
        });
        const { signal } = new AbortController();
        await publicStatsSnapshotJob.handler(makeContext({ signal }));
        expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({ signal }));
        expect(publicStatsSnapshotJob.exclusive).not.toBe(true);
    });

    it('reports the run failed when the service refuses to write an aborted run', async () => {
        mockGenerate.mockRejectedValueOnce(new Error('Snapshot run aborted before the write'));
        const result = await publicStatsSnapshotJob.handler(makeContext());
        expect(result.success).toBe(false);
        expect(result.processed).toBe(0);
    });

    it('passes dryRun through so nothing is written', async () => {
        mockGenerate.mockResolvedValueOnce({
            snapshotDate: '2026-12-23',
            rowsComposed: 28,
            rowsWritten: 0,
            rowsPurged: 0,
            degradedScopes: []
        });
        const result = await publicStatsSnapshotJob.handler(makeContext({ dryRun: true }));
        expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
    });

    it('skips with success outside production and fails in production when Umami is not configured', async () => {
        mockEnv.HOSPEDA_UMAMI_API_KEY = undefined;
        const dev = await publicStatsSnapshotJob.handler(makeContext());
        expect(dev.success).toBe(true);
        expect(dev.processed).toBe(0);
        mockEnv.NODE_ENV = 'production';
        const prod = await publicStatsSnapshotJob.handler(makeContext());
        expect(prod.success).toBe(false);
        expect(prod.errors).toBe(1);
        expect(mockGenerate).not.toHaveBeenCalled();
    });

    it('reports the run failed and does not throw when the snapshot cannot be composed', async () => {
        mockGenerate.mockRejectedValueOnce(new Error('Umami read "all/last30d stats" failed'));
        const ctx = makeContext();
        const result = await publicStatsSnapshotJob.handler(ctx);
        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(result.message).toContain('failed');
        expect(ctx.logger.error).toHaveBeenCalled();
    });
});
