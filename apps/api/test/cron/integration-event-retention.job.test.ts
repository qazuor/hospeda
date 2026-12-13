/**
 * HOS-2780 PR 5: the `integration-event-retention` cron wiring. The deletion itself
 * (400 days, all-terminal deliveries, retention flag) is tested against PostgreSQL in
 * service-core (integration-outbox-admin.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { purge, clock } = vi.hoisted(() => ({
    purge: vi.fn(),
    clock: { now: () => new Date('2026-12-01T03:50:00.000Z') }
}));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    deleteExpiredIntegrationEvents: purge
}));
vi.mock('../../src/utils/clock.js', () => ({ getClock: () => ({ clock }) }));

import { integrationEventRetentionJob } from '../../src/cron/jobs/integration-event-retention.job';

function context(dryRun = false): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: crypto.randomUUID(),
        correlationId: crypto.randomUUID(),
        dryRun
    };
}

describe('integration event retention cron', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => vi.restoreAllMocks());

    it('registers metadata (daily)', () =>
        expect(integrationEventRetentionJob).toMatchObject({
            name: 'integration-event-retention',
            schedule: '50 3 * * *',
            enabled: true
        }));

    it('passes the injected clock instant and maps the deleted count', async () => {
        // Arrange
        purge.mockResolvedValue({ deleted: 7, cutoff: new Date('2025-10-27T03:50:00.000Z') });

        // Act
        const result = await integrationEventRetentionJob.handler(context());

        // Assert
        expect(purge).toHaveBeenCalledWith({ now: clock.now() });
        expect(result).toMatchObject({ success: true, processed: 7, errors: 0 });
    });

    it('skips the service in dry run', async () => {
        expect(await integrationEventRetentionJob.handler(context(true))).toMatchObject({
            success: true,
            processed: 0
        });
        expect(purge).not.toHaveBeenCalled();
    });

    it('reports service errors', async () => {
        purge.mockRejectedValue(new Error('trigger refused'));
        expect(await integrationEventRetentionJob.handler(context())).toMatchObject({
            success: false,
            errors: 1
        });
    });
});
