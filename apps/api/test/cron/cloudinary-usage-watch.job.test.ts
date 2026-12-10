/**
 * HOS-2952: cloudinary-usage-watch cron — happy path, alert fan-out with email
 * de-duplication across runs, and the Cloudinary failure path (reported, never thrown).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    type AlertEmailDisposition,
    type CloudinaryUsageWatchDeps,
    createCloudinaryUsageWatchJob,
    type RunLockResult
} from '../../src/cron/jobs/cloudinary-usage-watch.job';
import type { RecordedWatchRun } from '../../src/cron/jobs/cloudinary-usage-watch.state';
import type { CronJobContext } from '../../src/cron/types';

const startedAt = new Date('2026-12-10T12:17:00Z');

function context(dryRun = false) {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt,
        runId: 'run',
        correlationId: 'corr',
        dryRun
    } satisfies CronJobContext;
}

function usage(usedPercent: number) {
    return {
        creditsUsed: (usedPercent / 100) * 25,
        creditsLimit: 25,
        usedPercent,
        plan: 'Free',
        providerUpdatedAt: '2026-12-10'
    };
}

/** Lock stub that always acquires. */
async function runUnlocked<T>(work: () => Promise<T>): Promise<RunLockResult<T>> {
    return { acquired: true, value: await work() };
}

function buildDeps(overrides: Partial<CloudinaryUsageWatchDeps> = {}) {
    const getUsage = vi.fn().mockResolvedValue(usage(16.96));
    const provider = {
        upload: vi.fn(),
        delete: vi.fn(),
        deleteByPrefix: vi.fn(),
        healthCheck: vi.fn(),
        getUsage
    };
    const deps = {
        getProvider: vi.fn(() => provider),
        loadRecentRuns: vi.fn(async (): Promise<readonly RecordedWatchRun[]> => []),
        resolveRecipients: vi.fn(() => ['ops@hospeda.com.ar']),
        sendAlertEmail: vi.fn(async (): Promise<AlertEmailDisposition> => 'sent'),
        withRunLock: vi.fn(runUnlocked) as CloudinaryUsageWatchDeps['withRunLock'],
        getThresholdPercent: vi.fn(() => 80),
        getCloudName: vi.fn(() => 'hospeda'),
        ...overrides
    } satisfies CloudinaryUsageWatchDeps;
    return { deps, getUsage };
}

describe('cloudinary-usage-watch cron (HOS-2952)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('records the reading as ok under the threshold and alerts nobody', async () => {
        // Arrange
        const { deps } = buildDeps();
        const ctx = context();

        // Act
        const result = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        // Assert
        expect(result).toMatchObject({
            success: true,
            errors: 0,
            processed: 1,
            details: {
                alertState: 'ok',
                thresholdPercent: 80,
                lastAlertEmailAt: null,
                reading: { usedPercent: 16.96, creditsLimit: 25, cloudName: 'hospeda' }
            }
        });
        expect(deps.sendAlertEmail).not.toHaveBeenCalled();
        expect(ctx.logger.error).not.toHaveBeenCalled();
    });

    it('on crossing, captures in Sentry, emails every recipient and records the send', async () => {
        const { deps } = buildDeps({
            getThresholdPercent: vi.fn(() => 10),
            resolveRecipients: vi.fn(() => ['a@hospeda.com.ar', 'b@hospeda.com.ar'])
        });
        const ctx = context();

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        expect(ctx.logger.error).toHaveBeenCalledWith(
            'Cloudinary usage crossed the alert threshold',
            expect.objectContaining({ usedPercent: 16.96, thresholdPercent: 10 }),
            { capture: true }
        );
        expect(deps.sendAlertEmail).toHaveBeenCalledTimes(2);
        expect(deps.sendAlertEmail).toHaveBeenCalledWith(
            expect.objectContaining({ recipientEmail: 'a@hospeda.com.ar', thresholdPercent: 10 })
        );
        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({
            alertState: 'alert',
            severity: 'warning',
            emailSettled: true,
            lastAlertEmailSeverity: 'warning',
            notifiedSeverity: 'warning'
        });
        expect(typeof result.details?.lastAlertEmailAt).toBe('string');
    });

    it('does not email again an hour later while still above the threshold', async () => {
        // Arrange: the previous run alerted and delivered 1h ago.
        const firstRun = await createCloudinaryUsageWatchJob({
            deps: buildDeps({ getThresholdPercent: vi.fn(() => 10) }).deps
        }).handler(context());
        const { deps } = buildDeps({
            getThresholdPercent: vi.fn(() => 10),
            loadRecentRuns: vi.fn(async () => [
                { dryRun: false, startedAt: new Date(), details: firstRun.details }
            ])
        });
        const ctx = context();

        // Act
        const result = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        // Assert
        expect(deps.sendAlertEmail).not.toHaveBeenCalled();
        expect(ctx.logger.error).not.toHaveBeenCalled();
        expect(result.details?.lastAlertEmailAt).toBe(firstRun.details?.lastAlertEmailAt);
    });

    it('retries next run when the alert email errored for every recipient', async () => {
        // Arrange: the crossing run's email throws in the notification layer.
        const failingRun = await createCloudinaryUsageWatchJob({
            deps: buildDeps({
                getThresholdPercent: vi.fn(() => 10),
                sendAlertEmail: vi.fn(async (): Promise<AlertEmailDisposition> => 'error')
            }).deps
        }).handler(context());
        const { deps } = buildDeps({
            getThresholdPercent: vi.fn(() => 10),
            loadRecentRuns: vi.fn(async () => [
                { dryRun: false, startedAt: new Date(), details: failingRun.details }
            ])
        });
        const ctx = context();

        // Act: the next hour.
        const nextRun = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        // Assert: first run partial with nothing recorded; the next one resends, once.
        expect(failingRun).toMatchObject({ success: true, errors: 1 });
        expect(failingRun.details).toMatchObject({ emailSettled: false, lastAlertEmailAt: null });
        expect(deps.sendAlertEmail).toHaveBeenCalledTimes(1);
        expect(ctx.logger.error).not.toHaveBeenCalled();
        expect(nextRun.details).toMatchObject({ emailSettled: true });
    });

    it.each([
        'send-failed',
        'skipped'
    ] as const)('treats %s as settled: no partial run and no resend the next hour', async (disposition) => {
        const firstRun = await createCloudinaryUsageWatchJob({
            deps: buildDeps({
                getThresholdPercent: vi.fn(() => 10),
                sendAlertEmail: vi.fn(async (): Promise<AlertEmailDisposition> => disposition)
            }).deps
        }).handler(context());
        const { deps } = buildDeps({
            getThresholdPercent: vi.fn(() => 10),
            loadRecentRuns: vi.fn(async () => [
                { dryRun: false, startedAt: new Date(), details: firstRun.details }
            ])
        });

        await createCloudinaryUsageWatchJob({ deps }).handler(context());

        expect(firstRun).toMatchObject({ success: true, errors: 0 });
        expect(typeof firstRun.details?.lastAlertEmailAt).toBe('string');
        expect(deps.sendAlertEmail).not.toHaveBeenCalled();
    });

    it('does not resend to everyone when one recipient settled and another errored', async () => {
        const send = vi
            .fn<() => Promise<AlertEmailDisposition>>()
            .mockResolvedValueOnce('sent')
            .mockResolvedValueOnce('unavailable');
        const { deps } = buildDeps({
            getThresholdPercent: vi.fn(() => 10),
            resolveRecipients: vi.fn(() => ['a@hospeda.com.ar', 'b@hospeda.com.ar']),
            sendAlertEmail: send
        });

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(context());

        expect(result).toMatchObject({ success: true, errors: 1 });
        expect(result.details).toMatchObject({ emailSettled: true });
        expect(typeof result.details?.lastAlertEmailAt).toBe('string');
    });

    it('escalation to 100 % sends Sentry and email inside the 24h window of the 80 % alert', async () => {
        // Arrange: the 80 % alert went out an hour ago.
        const warningRun = await createCloudinaryUsageWatchJob({
            deps: buildDeps({
                getProvider: vi.fn(() => ({
                    upload: vi.fn(),
                    delete: vi.fn(),
                    deleteByPrefix: vi.fn(),
                    healthCheck: vi.fn(),
                    getUsage: vi.fn().mockResolvedValue(usage(85))
                }))
            }).deps
        }).handler(context());
        const { deps, getUsage } = buildDeps({
            loadRecentRuns: vi.fn(async () => [
                { dryRun: false, startedAt: new Date(), details: warningRun.details }
            ])
        });
        getUsage.mockResolvedValue(usage(100));
        const ctx = context();

        // Act
        const result = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        // Assert
        expect(warningRun.details).toMatchObject({ severity: 'warning', emailSettled: true });
        expect(ctx.logger.error).toHaveBeenCalledWith(
            'Cloudinary usage reached its credit limit',
            expect.objectContaining({ severity: 'critical', usedPercent: 100 }),
            { capture: true }
        );
        expect(deps.sendAlertEmail).toHaveBeenCalledTimes(1);
        expect(result.details).toMatchObject({
            severity: 'critical',
            lastAlertEmailSeverity: 'critical',
            notifiedSeverity: 'critical'
        });
    });

    it('skips without reading Cloudinary when another run holds the advisory lock', async () => {
        const { deps, getUsage } = buildDeps({
            withRunLock: vi.fn(async () => ({
                acquired: false as const
            })) as CloudinaryUsageWatchDeps['withRunLock']
        });

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(context());

        expect(result).toMatchObject({
            success: true,
            details: { skipped: true, reason: 'lock_not_acquired' }
        });
        expect(getUsage).not.toHaveBeenCalled();
        expect(deps.sendAlertEmail).not.toHaveBeenCalled();
    });

    it('does not crash when Cloudinary fails: records a failed run and reports it to Sentry', async () => {
        const { deps, getUsage } = buildDeps();
        getUsage.mockRejectedValueOnce(new Error('Cloudinary usage request failed: down'));
        const ctx = context();

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        expect(result).toMatchObject({
            success: false,
            errors: 1,
            message: 'Cloudinary usage check failed: Cloudinary usage request failed: down'
        });
        expect(result.details).not.toHaveProperty('reading');
        expect(ctx.logger.error).toHaveBeenCalledWith(
            'Cloudinary usage check failed',
            expect.objectContaining({ error: 'Cloudinary usage request failed: down' }),
            { capture: true }
        );
        expect(deps.sendAlertEmail).not.toHaveBeenCalled();
    });

    it('treats an unreadable history as a crossing instead of failing the run', async () => {
        const { deps } = buildDeps({
            getThresholdPercent: vi.fn(() => 10),
            loadRecentRuns: vi.fn(async () => {
                throw new Error('db down');
            })
        });

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(context());

        expect(result.success).toBe(true);
        expect(deps.sendAlertEmail).toHaveBeenCalledTimes(1);
    });

    it('dry run reads usage but sends nothing and captures nothing', async () => {
        const { deps } = buildDeps({ getThresholdPercent: vi.fn(() => 10) });
        const ctx = context(true);

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(ctx);

        expect(result.details).toMatchObject({ dryRun: true, alertState: 'alert', emailDue: true });
        expect(deps.sendAlertEmail).not.toHaveBeenCalled();
        expect(ctx.logger.error).not.toHaveBeenCalled();
    });

    it('skips cleanly when no usage-reporting provider is configured', async () => {
        const { deps } = buildDeps({ getProvider: vi.fn(() => null) });

        const result = await createCloudinaryUsageWatchJob({ deps }).handler(context());

        expect(result).toMatchObject({ success: true, details: { skipped: true } });
    });
});
