/**
 * Tests for the entity-views-purge cron job (SPEC-159 T-011).
 *
 * Verifies:
 *  - Job metadata (name, schedule, enabled flag).
 *  - Dry-run path skips the model call.
 *  - Normal path calls purgeOlderThan with days: 120 and surfaces the deleted count.
 *  - Zero-deletion (no-op) still records a successful result.
 *  - Model errors produce a failed CronJobResult (no unhandled rejection).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

// ─── Hoisted mocks ────────────────────────────────────────────────────────────

const {
    mockPurgeOlderThan,
    mockPurgeClicks,
    mockPurgeInteractions,
    mockPurgeFavorites,
    mockUnfinalized,
    mockRollUpInteractions,
    mockPurgeUnrolled,
    mockTx,
    mockExecuted
} = vi.hoisted(() => {
    const executed: string[] = [];
    return {
        mockExecuted: executed,
        mockTx: {
            execute: async (q: { queryChunks?: unknown[] }) => {
                executed.push(JSON.stringify(q.queryChunks ?? q));
            }
        },
        mockPurgeOlderThan: vi.fn(),
        mockPurgeClicks: vi.fn(),
        mockPurgeInteractions: vi.fn(),
        mockPurgeFavorites: vi.fn(),
        mockUnfinalized: vi.fn(),
        mockRollUpInteractions: vi.fn(),
        mockPurgeUnrolled: vi.fn()
    };
});

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        withTransaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(mockTx),
        entityViewModel: { purgeOlderThan: mockPurgeOlderThan },
        // `partner_logo_clicks` is purged by this same job on the same horizon
        // (HOS-1063 A-3). Leaving it out of the mock does not skip it: the job
        // reaches the REAL singleton through `...actual` and the run fails with
        // no database, which is how this test broke.
        partnerLogoClickModel: { purgeOlderThan: mockPurgeClicks },
        // `entity_interactions` rides the same cron and horizon (HOS-2256).
        entityInteractionModel: {
            purgeOlderThan: mockPurgeInteractions,
            listUnfinalizedClosedMonths: mockUnfinalized,
            rollUpMonth: mockRollUpInteractions,
            purgeExpiredUnrolled: mockPurgeUnrolled
        },
        // `entity_favorite_activity` rides the same cron and horizon (HOS-2187).
        entityFavoriteActivityModel: { purgeOlderThan: mockPurgeFavorites }
    };
});

// ─── Import under test (after mocks are in place) ────────────────────────────

import { entityViewsPurgeJob } from '../../src/cron/jobs/entity-views-purge.job';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeCronContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: 'run-00000000-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('entityViewsPurgeJob', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUnfinalized.mockResolvedValue([]);
        mockRollUpInteractions.mockResolvedValue(0);
        mockPurgeUnrolled.mockResolvedValue(0);
        mockPurgeOlderThan.mockResolvedValue(0);
        mockPurgeClicks.mockResolvedValue(0);
        mockPurgeInteractions.mockResolvedValue(0);
        mockPurgeFavorites.mockResolvedValue(0);
    });

    // ── Metadata ──────────────────────────────────────────────────────────────

    it('is registered with the expected name, 3:30 UTC nightly schedule, and enabled flag', () => {
        expect(entityViewsPurgeJob.name).toBe('entity-views-purge');
        expect(entityViewsPurgeJob.schedule).toBe('30 3 * * *');
        expect(entityViewsPurgeJob.enabled).toBe(true);
    });

    // ── Dry-run ───────────────────────────────────────────────────────────────

    it('skips the purge in dry-run mode and does not call the model', async () => {
        const result = await entityViewsPurgeJob.handler(makeCronContext({ dryRun: true }));

        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(mockPurgeOlderThan).not.toHaveBeenCalled();
        expect(mockPurgeClicks).not.toHaveBeenCalled();
        expect(mockPurgeInteractions).not.toHaveBeenCalled();
    });

    // ── Normal path ───────────────────────────────────────────────────────────

    it('cannot start another delete once the runner deadline passed (HOS-2781)', async () => {
        mockExecuted.length = 0;
        mockPurgeOlderThan.mockClear();
        mockPurgeClicks.mockClear();
        mockPurgeInteractions.mockClear();

        const result = await entityViewsPurgeJob.handler(
            makeCronContext({ deadlineAt: new Date(Date.now() - 1_000) })
        );

        expect(result.success).toBe(false);
        expect(mockPurgeOlderThan).not.toHaveBeenCalled();
        expect(mockPurgeClicks).not.toHaveBeenCalled();
        expect(mockPurgeInteractions).not.toHaveBeenCalled();
        expect(mockPurgeFavorites).not.toHaveBeenCalled();
        expect(mockExecuted).toHaveLength(0);
    });

    it('calls purgeOlderThan with days: 120 and reports the deleted count', async () => {
        mockExecuted.length = 0;
        mockPurgeOlderThan.mockResolvedValue(42);
        mockPurgeClicks.mockResolvedValue(7);
        mockPurgeInteractions.mockResolvedValue(5);
        mockPurgeFavorites.mockResolvedValue(3);

        const result = await entityViewsPurgeJob.handler(makeCronContext());

        expect(mockPurgeOlderThan).toHaveBeenCalledOnce();
        expect(mockPurgeOlderThan).toHaveBeenCalledWith({ days: 120 }, mockTx);
        // Both tables carry `visitor_hash`, so both are purged on the same
        // horizon by the same job — asserted with DIFFERENT counts so a
        // `processed` that dropped one of them cannot still add up.
        expect(mockPurgeClicks).toHaveBeenCalledOnce();
        expect(mockPurgeClicks).toHaveBeenCalledWith({ days: 120 }, mockTx);
        expect(mockPurgeInteractions).toHaveBeenCalledOnce();
        expect(mockPurgeInteractions).toHaveBeenCalledWith({ days: 120 }, mockTx);
        expect(mockPurgeFavorites).toHaveBeenCalledOnce();
        expect(mockPurgeFavorites).toHaveBeenCalledWith({ days: 120 }, mockTx);

        // HOS-2781: each unbounded delete runs under its own statement budget.
        expect(mockExecuted).toHaveLength(5);
        for (const stmt of mockExecuted) {
            expect(stmt).toContain('SET LOCAL statement_timeout = 120000');
        }

        expect(result.success).toBe(true);
        expect(result.processed).toBe(57);
        expect(result.errors).toBe(0);
        expect(result.details).toMatchObject({
            deleted: 42,
            deletedClicks: 7,
            deletedInteractions: 5,
            deletedFavorites: 3,
            retentionDays: 120
        });
    });

    // ── Zero-deletion (no-op) ─────────────────────────────────────────────────

    it('records a successful result when 0 rows are deleted (no-op run)', async () => {
        mockPurgeOlderThan.mockResolvedValue(0);
        mockPurgeClicks.mockResolvedValue(0);
        mockPurgeInteractions.mockResolvedValue(0);
        mockPurgeFavorites.mockResolvedValue(0);

        const result = await entityViewsPurgeJob.handler(makeCronContext());

        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(result.errors).toBe(0);
        expect(mockPurgeOlderThan).toHaveBeenCalledWith({ days: 120 }, mockTx);
        expect(mockPurgeClicks).toHaveBeenCalledWith({ days: 120 }, mockTx);
    });

    // ── Error path ────────────────────────────────────────────────────────────

    it('returns a failed result (no unhandled rejection) when the model throws', async () => {
        mockPurgeOlderThan.mockRejectedValue(new Error('connection refused'));
        mockPurgeClicks.mockResolvedValue(0);
        mockPurgeInteractions.mockResolvedValue(0);
        mockPurgeFavorites.mockResolvedValue(0);

        const result = await entityViewsPurgeJob.handler(makeCronContext());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(result.processed).toBe(0);
        expect(result.message).toContain('connection refused');
    });

    it('logs the error when the model throws', async () => {
        mockPurgeOlderThan.mockRejectedValue(new Error('timeout'));
        mockPurgeClicks.mockResolvedValue(0);
        mockPurgeInteractions.mockResolvedValue(0);
        mockPurgeFavorites.mockResolvedValue(0);

        const ctx = makeCronContext();
        await entityViewsPurgeJob.handler(ctx);

        expect(ctx.logger.error).toHaveBeenCalledOnce();
        const [, logData] = (ctx.logger.error as ReturnType<typeof vi.fn>).mock.calls[0] as [
            string,
            Record<string, unknown>
        ];
        expect(logData?.error).toBe('timeout');
    });

    // ── HOS-2187: finality and the retention ceiling ──────────────────────────

    it('makes a last attempt to finalize every closed month before deleting anything', async () => {
        mockUnfinalized.mockResolvedValue([
            new Date('2026-05-15T12:00:00.000Z'),
            new Date('2026-06-15T12:00:00.000Z')
        ]);
        const order: string[] = [];
        mockRollUpInteractions.mockImplementation(async () => {
            order.push('rollup');
            return 1;
        });
        mockPurgeInteractions.mockImplementation(async () => {
            order.push('purge');
            return 0;
        });
        const ctx = makeCronContext();

        await entityViewsPurgeJob.handler(ctx);

        expect(mockRollUpInteractions).toHaveBeenCalledTimes(2);
        expect(mockRollUpInteractions).toHaveBeenCalledWith(
            { month: new Date('2026-05-15T12:00:00.000Z'), now: ctx.startedAt },
            mockTx
        );
        expect(order).toEqual(['rollup', 'rollup', 'purge']);
    });

    it('enforces the 120-day ceiling after the attempt and reports unrolled rows as a captured error', async () => {
        mockPurgeUnrolled.mockResolvedValue(7);
        const ctx = makeCronContext();

        const result = await entityViewsPurgeJob.handler(ctx);

        expect(mockPurgeUnrolled).toHaveBeenCalledWith({ days: 120 }, mockTx);
        expect(ctx.logger.error).toHaveBeenCalledWith(
            expect.stringContaining('no finalized rollup'),
            expect.objectContaining({ deletedUnrolled: 7, retentionDays: 120 }),
            { capture: true }
        );
        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({ deletedUnrolled: 7 });
    });

    it('stays quiet when the ceiling finds nothing unrolled', async () => {
        const ctx = makeCronContext();

        await entityViewsPurgeJob.handler(ctx);

        expect(mockPurgeUnrolled).toHaveBeenCalledOnce();
        expect(ctx.logger.error).not.toHaveBeenCalled();
    });

    // ── HOS-2187: the ceiling must not depend on the rollup ───────────────────

    describe('when the last rollup attempt fails', () => {
        const expectDeletesStillRan = (ctx: CronJobContext) => {
            expect(mockPurgeInteractions).toHaveBeenCalledWith({ days: 120 }, mockTx);
            expect(mockPurgeUnrolled).toHaveBeenCalledWith({ days: 120 }, mockTx);
            expect(mockPurgeFavorites).toHaveBeenCalledWith({ days: 120 }, mockTx);
            expect(ctx.logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Last rollup attempt'),
                expect.objectContaining({ budgetMs: 40_000 }),
                { capture: true }
            );
        };

        it('still runs the ceiling and the favorites purge when rolling a month rejects', async () => {
            mockUnfinalized.mockResolvedValue([new Date('2026-05-15T12:00:00.000Z')]);
            mockRollUpInteractions.mockRejectedValue(new Error('rollup exploded'));
            mockPurgeUnrolled.mockResolvedValue(4);
            const ctx = makeCronContext();

            const result = await entityViewsPurgeJob.handler(ctx);

            expectDeletesStillRan(ctx);
            // The ceiling's own capture still fires, with the unrolled count.
            expect(ctx.logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Retention ceiling deleted'),
                expect.objectContaining({ deletedUnrolled: 4 }),
                { capture: true }
            );
            expect(result.success).toBe(true);
        });

        it('still runs the deletes when listing the unfinalized months rejects', async () => {
            mockUnfinalized.mockRejectedValue(new Error('list failed'));
            const ctx = makeCronContext();

            const result = await entityViewsPurgeJob.handler(ctx);

            expectDeletesStillRan(ctx);
            expect(result.success).toBe(true);
        });

        it('runs the deletes at the timeout and swallows a subsequent rollup rejection', async () => {
            vi.useFakeTimers();
            try {
                mockUnfinalized.mockResolvedValue([new Date('2026-05-15T12:00:00.000Z')]);
                mockRollUpInteractions.mockImplementation(
                    () =>
                        new Promise((_resolve, reject) => {
                            setTimeout(() => reject(new Error('late rollup failure')), 41_000);
                        })
                );
                mockPurgeUnrolled.mockResolvedValue(2);
                const ctx = makeCronContext();

                const running = entityViewsPurgeJob.handler(ctx);
                // Just under the budget nothing has been deleted: the attempt is still allowed to run.
                await vi.advanceTimersByTimeAsync(39_000);
                expect(mockPurgeInteractions).not.toHaveBeenCalled();
                await vi.advanceTimersByTimeAsync(1_000);
                const result = await running;

                expectDeletesStillRan(ctx);
                expect(ctx.logger.error).toHaveBeenCalledWith(
                    expect.stringContaining('Last rollup attempt'),
                    expect.objectContaining({ error: expect.stringContaining('budget') }),
                    { capture: true }
                );
                expect(mockPurgeUnrolled).toHaveBeenCalledOnce();
                expect(result.success).toBe(true);
                await vi.advanceTimersByTimeAsync(1_000);
                expect(ctx.logger.error).not.toHaveBeenCalledWith(
                    expect.anything(),
                    expect.objectContaining({ error: 'late rollup failure' }),
                    expect.anything()
                );
            } finally {
                vi.useRealTimers();
            }
        });

        it('does not start a second month when the first finishes after the shared budget', async () => {
            vi.useFakeTimers();
            try {
                mockUnfinalized.mockResolvedValue([
                    new Date('2026-05-01T12:00:00.000Z'),
                    new Date('2026-06-01T12:00:00.000Z')
                ]);
                mockRollUpInteractions.mockImplementationOnce(
                    () => new Promise((resolve) => setTimeout(() => resolve(1), 41_000))
                );

                const running = entityViewsPurgeJob.handler(makeCronContext());
                await vi.advanceTimersByTimeAsync(41_000);

                expect((await running).success).toBe(true);
                expect(mockPurgeUnrolled).toHaveBeenCalledOnce();
                expect(mockRollUpInteractions).toHaveBeenCalledOnce();
            } finally {
                vi.useRealTimers();
            }
        });

        it('leaves time for the deletes when the earlier purges consumed most of the job budget', async () => {
            vi.useFakeTimers();
            try {
                mockUnfinalized.mockImplementation(() => new Promise(() => undefined));
                const ctx = makeCronContext({ deadlineAt: new Date(Date.now() + 30_000) });

                const running = entityViewsPurgeJob.handler(ctx);
                await vi.advanceTimersByTimeAsync(40_000);

                expect((await running).success).toBe(true);
                expect(mockPurgeInteractions).toHaveBeenCalledOnce();
                expect(mockPurgeUnrolled).toHaveBeenCalledOnce();
                expect(mockPurgeFavorites).toHaveBeenCalledOnce();
            } finally {
                vi.useRealTimers();
            }
        });
    });
});
