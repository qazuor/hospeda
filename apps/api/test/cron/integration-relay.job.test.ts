import { describe, expect, it, vi } from 'vitest';
import {
    createIntegrationRelayJob,
    type IntegrationRelayDeps,
    integrationRelayJob
} from '../../src/cron/jobs/integration-relay.job';
import type { CronJobContext } from '../../src/cron/types';

const STARTED_AT = new Date('2026-12-05T10:00:00.000Z');

function makeCronContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: STARTED_AT,
        runId: 'run-00000000-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

function makeDeps(overrides: Partial<IntegrationRelayDeps> = {}): IntegrationRelayDeps {
    return {
        translate: vi.fn(async () => ({
            facts: 4,
            untranslated: 1,
            drafts: 3,
            inserted: 2,
            skipped: 1,
            quarantined: []
        })),
        readBacklog: vi.fn(async () => ({ pending: 0, oldestCapturedAt: null })),
        lagWarningMs: 10 * 60 * 1000,
        ...overrides
    };
}

describe('integrationRelayJob', () => {
    it('is registered every minute (D-3)', () => {
        expect(integrationRelayJob.name).toBe('integration-relay');
        expect(integrationRelayJob.schedule).toBe('* * * * *');
        expect(integrationRelayJob.enabled).toBe(true);
        expect(integrationRelayJob.timeoutMs).toBeLessThan(60_000);
    });

    it('runs one translate step and reports its counts', async () => {
        // Arrange
        const deps = makeDeps();
        const job = createIntegrationRelayJob({ buildDeps: async () => deps });
        const ctx = makeCronContext();

        // Act
        const result = await job.handler(ctx);

        // Assert
        expect(deps.translate).toHaveBeenCalledTimes(1);
        expect(result.success).toBe(true);
        expect(result.processed).toBe(4);
        expect(result.errors).toBe(0);
        expect(result.details).toMatchObject({ inserted: 2, skipped: 1, pending: 0 });
        expect(ctx.logger.warn).not.toHaveBeenCalled();
    });

    it('translates nothing on a dry run and only reports the backlog', async () => {
        const deps = makeDeps({
            readBacklog: vi.fn(async () => ({ pending: 7, oldestCapturedAt: STARTED_AT }))
        });
        const job = createIntegrationRelayJob({ buildDeps: async () => deps });

        const result = await job.handler(makeCronContext({ dryRun: true }));

        expect(deps.translate).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({ dryRun: true, pending: 7, oldestFactAgeMs: 0 });
    });

    it('warns when the oldest untranslated fact is older than the threshold', async () => {
        const deps = makeDeps({
            readBacklog: vi.fn(async () => ({
                pending: 3,
                oldestCapturedAt: new Date(STARTED_AT.getTime() - 11 * 60 * 1000)
            }))
        });
        const ctx = makeCronContext();

        await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(ctx);

        expect(ctx.logger.warn).toHaveBeenCalledTimes(1);
        expect(vi.mocked(ctx.logger.warn).mock.calls[0]?.[1]).toMatchObject({
            pending: 3,
            oldestFactAgeMs: 11 * 60 * 1000
        });
    });

    it('logs every quarantined draft as a captured error and counts it', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () => ({
                facts: 1,
                untranslated: 0,
                drafts: 1,
                inserted: 1,
                skipped: 0,
                quarantined: [
                    { naturalKey: 'user.created:x', type: 'user.created' as const, reason: 'email' }
                ]
            }))
        });
        const ctx = makeCronContext();

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            ctx
        );

        expect(result.errors).toBe(1);
        expect(ctx.logger.error).toHaveBeenCalledWith(
            expect.stringContaining('quarantined'),
            expect.objectContaining({ naturalKey: 'user.created:x' }),
            { capture: true }
        );
    });

    it('fails the run, without throwing, when the translate step throws', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () => {
                throw new Error('translator exploded');
            })
        });
        const ctx = makeCronContext();

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            ctx
        );

        expect(result.success).toBe(false);
        expect(result.message).toBe('translator exploded');
        expect(ctx.logger.error).toHaveBeenCalledWith(
            'Integration relay failed',
            { error: 'translator exploded' },
            { capture: true }
        );
    });
});
