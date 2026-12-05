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

const MINUTE = 60 * 1000;

function translated(
    overrides: Partial<Awaited<ReturnType<IntegrationRelayDeps['translate']>>> = {}
): Awaited<ReturnType<IntegrationRelayDeps['translate']>> {
    return {
        skippedReason: null,
        stoppedEarly: false,
        facts: 4,
        translated: 4,
        drafts: 3,
        failed: [],
        registeredTables: ['users'],
        inserted: 2,
        skipped: 1,
        quarantined: [],
        ...overrides
    };
}

function tableBacklog(input: {
    readonly tableName: string;
    readonly pending: number;
    readonly failed?: number;
    readonly ageMinutes: number | null;
}) {
    return {
        tableName: input.tableName,
        pending: input.pending,
        failed: input.failed ?? 0,
        oldestCapturedAt:
            input.ageMinutes === null
                ? null
                : new Date(STARTED_AT.getTime() - input.ageMinutes * MINUTE)
    };
}

function backlogOf(rows: ReadonlyArray<ReturnType<typeof tableBacklog>>) {
    return async () => ({
        pending: rows.reduce((sum, row) => sum + row.pending, 0),
        oldestCapturedAt: null,
        failed: rows.reduce((sum, row) => sum + row.failed, 0),
        byTable: rows
    });
}

function makeDeps(overrides: Partial<IntegrationRelayDeps> = {}): IntegrationRelayDeps {
    return {
        translate: vi.fn(async () => translated()),
        readBacklog: vi.fn(backlogOf([])),
        readOldestPending: vi.fn(async () => null),
        registeredTables: ['users'],
        lagWarningMs: 10 * MINUTE,
        ...overrides
    };
}

describe('integrationRelayJob', () => {
    it('is registered every minute (D-3)', () => {
        expect(integrationRelayJob.name).toBe('integration-relay');
        expect(integrationRelayJob.schedule).toBe('* * * * *');
        expect(integrationRelayJob.enabled).toBe(true);
        // Overlap is the try-lock's job: `exclusive` is reserved for MP-calling crons.
        expect(integrationRelayJob.exclusive).toBeUndefined();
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
            readBacklog: vi.fn(
                backlogOf([tableBacklog({ tableName: 'users', pending: 7, ageMinutes: 0 })])
            )
        });
        const job = createIntegrationRelayJob({ buildDeps: async () => deps });

        const result = await job.handler(makeCronContext({ dryRun: true }));

        expect(deps.translate).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({ dryRun: true, pending: 7, oldestFactAgeMs: 0 });
    });

    it('warns when the oldest fact of a table with a translator is older than the threshold', async () => {
        const deps = makeDeps({
            readBacklog: vi.fn(
                backlogOf([
                    tableBacklog({ tableName: 'subscription', pending: 9, ageMinutes: 600 }),
                    tableBacklog({ tableName: 'users', pending: 3, ageMinutes: 11 })
                ])
            )
        });
        const ctx = makeCronContext();

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            ctx
        );

        expect(ctx.logger.warn).toHaveBeenCalledTimes(1);
        expect(vi.mocked(ctx.logger.warn).mock.calls[0]?.[1]).toMatchObject({
            pending: 3,
            oldestFactAgeMs: 11 * MINUTE,
            withoutTranslator: [
                { tableName: 'subscription', pending: 9, failed: 0, oldestFactAgeMs: 600 * MINUTE }
            ]
        });
        expect(result.details).toMatchObject({
            pending: 3,
            withoutTranslator: [{ tableName: 'subscription', pending: 9 }]
        });
    });

    it('never warns about facts that only wait for a translator, and reports them per table', async () => {
        const deps = makeDeps({
            registeredTables: [],
            readBacklog: vi.fn(
                backlogOf([
                    tableBacklog({ tableName: 'trial', pending: 2, ageMinutes: 90 }),
                    tableBacklog({ tableName: 'users', pending: 5, failed: 1, ageMinutes: 300 })
                ])
            )
        });
        const ctx = makeCronContext();

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            ctx
        );

        expect(ctx.logger.warn).not.toHaveBeenCalled();
        expect(result.details).toMatchObject({
            pending: 0,
            oldestFactAgeMs: null,
            failedFacts: 1,
            withoutTranslator: [
                { tableName: 'trial', pending: 2, oldestFactAgeMs: 90 * MINUTE },
                { tableName: 'users', pending: 5, failed: 1, oldestFactAgeMs: 300 * MINUTE }
            ]
        });
    });

    it('pays nothing for the backlog on an idle run with no registered table', async () => {
        const deps = makeDeps({
            registeredTables: [],
            translate: vi.fn(async () => translated({ facts: 0, translated: 0 }))
        });
        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            makeCronContext()
        );
        expect(deps.readBacklog).not.toHaveBeenCalled();
        expect(deps.readOldestPending).not.toHaveBeenCalled();
        expect(result.details).toMatchObject({ pending: 0, oldestFactAgeMs: null });
    });

    it('probes only the oldest pending fact on an idle run, and stays quiet when it is young', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () => translated({ facts: 0, translated: 0 })),
            readOldestPending: vi.fn(async () => new Date(STARTED_AT.getTime() - 2 * MINUTE))
        });
        const ctx = makeCronContext();
        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            ctx
        );
        expect(deps.readOldestPending).toHaveBeenCalledTimes(1);
        expect(deps.readBacklog).not.toHaveBeenCalled();
        expect(ctx.logger.warn).not.toHaveBeenCalled();
        expect(result.details).toMatchObject({ oldestFactAgeMs: 2 * MINUTE });
    });

    it('reads the full backlog and warns when an idle run finds an old unreadable fact', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () => translated({ facts: 0, translated: 0 })),
            readOldestPending: vi.fn(async () => new Date(STARTED_AT.getTime() - 30 * MINUTE)),
            readBacklog: vi.fn(
                backlogOf([tableBacklog({ tableName: 'users', pending: 4, ageMinutes: 30 })])
            )
        });
        const ctx = makeCronContext();
        await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(ctx);
        expect(deps.readBacklog).toHaveBeenCalledTimes(1);
        expect(ctx.logger.warn).toHaveBeenCalledTimes(1);
    });

    it('logs every failed fact as a captured error and counts it', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () =>
                translated({
                    facts: 2,
                    translated: 1,
                    failed: [{ factId: 42, tableName: 'users', reason: 'Error' }]
                })
            )
        });
        const ctx = makeCronContext();

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            ctx
        );

        expect(result.success).toBe(true);
        expect(result.processed).toBe(1);
        expect(result.errors).toBe(1);
        expect(ctx.logger.error).toHaveBeenCalledWith(
            expect.stringContaining('marked failed'),
            { factId: 42, tableName: 'users', reason: 'Error' },
            { capture: true }
        );
    });

    it('logs every quarantined draft as a captured error and counts it', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () =>
                translated({
                    quarantined: [
                        {
                            naturalKey: 'user.created:x',
                            type: 'user.created' as const,
                            reason: 'data.email:invalid_format'
                        }
                    ]
                })
            )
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

    it('reports skipped: lock_held when another run holds the relay lock', async () => {
        const deps = makeDeps({
            translate: vi.fn(async () => translated({ skippedReason: 'lock_held', facts: 0 }))
        });

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            makeCronContext()
        );

        expect(result).toMatchObject({
            success: true,
            processed: 0,
            details: { skipped: 'lock_held' }
        });
        expect(deps.readBacklog).not.toHaveBeenCalled();
    });

    it('passes the run signal and deadline to the translate step and reports an early stop', async () => {
        const controller = new AbortController();
        const deadlineAt = new Date(STARTED_AT.getTime() + 50_000);
        const deps = makeDeps({
            translate: vi.fn(async () => translated({ stoppedEarly: true, translated: 1 }))
        });

        const result = await createIntegrationRelayJob({ buildDeps: async () => deps }).handler(
            makeCronContext({ signal: controller.signal, deadlineAt })
        );

        expect(deps.translate).toHaveBeenCalledWith({ signal: controller.signal, deadlineAt });
        expect(result.details).toMatchObject({ stoppedEarly: true, translated: 1 });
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
