/**
 * Entity Views Purge Job (SPEC-159 T-011)
 *
 * Hard-deletes `entity_views` telemetry rows older than {@link ENTITY_VIEWS_RETENTION_DAYS}
 * days, bounding the append-only table in compliance with GDPR-lite data
 * minimisation principles.
 *
 * **Retention derivation:**
 * Owner decision 2026-11-16 (HOS-2256 OQ-2): 120 days. The widest analytics
 * window the panels show is 90 days (HOS-2261), which leaves 30 days of margin
 * for a nightly cron that did not run. Before that the horizon was 95 days (a
 * 30-day window plus a 65-day buffer, SPEC-159 §5). The same horizon covers
 * `entity_views`, `partner_logo_clicks` and `entity_interactions`. Cost
 * accepted: pseudonymised hashes live 25 days longer.
 *
 * Schedule: Nightly at 3:30 Buenos Aires time — in the existing off-peak maintenance band
 * (03:00–04:00 Buenos Aires time) but 30 minutes after the 3:00 Buenos Aires time batch, avoiding thundering herd.
 *
 * @module cron/jobs/entity-views-purge
 */

import type { StatementBudgetTx } from '../statement-budget.js';
import type { CronJobDefinition } from '../types.js';

/** Whole-job budget; each bulk statement may use all of it (HOS-2781). */
const JOB_TIMEOUT_MS = 120_000;

/**
 * TTL threshold in days for the telemetry tables this job purges.
 *
 * 90-day widest panel window (HOS-2261) + 30-day margin for missed nightly
 * runs = 120 days (owner decision 2026-11-16, HOS-2256 OQ-2).
 */
const ENTITY_VIEWS_RETENTION_DAYS = 120;

/**
 * Wall-clock budget of the LAST rollup attempt before the interaction deletes
 * (HOS-2187). It is a best effort, so it must never be allowed to eat the time the
 * deletes themselves need: at most 40s, and at most a third of the remaining
 * job budget after the earlier purges.
 */
const LAST_ROLLUP_ATTEMPT_MS = 40_000;

/** Rejects after `ms`, so a rollup that never settles cannot hold the run hostage. */
function timeoutAfter(ms: number): { promise: Promise<never>; cancel: () => void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const promise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
            () => reject(new Error(`last rollup attempt exceeded its ${ms}ms budget`)),
            ms
        );
    });
    return { promise, cancel: () => clearTimeout(timer) };
}

/**
 * Entity views purge job definition.
 *
 * Schedule: Daily at 3:30 Buenos Aires time.
 * Purpose: Bound the entity_views append-only telemetry table.
 */
export const entityViewsPurgeJob: CronJobDefinition = {
    name: 'entity-views-purge',
    description: `Purge entity_views, partner_logo_clicks, entity_interactions and entity_favorite_activity rows older than ${ENTITY_VIEWS_RETENTION_DAYS} days (GDPR-lite data minimisation)`,
    schedule: '30 3 * * *', // Daily at 3:30 Buenos Aires time
    enabled: true,
    timeoutMs: JOB_TIMEOUT_MS, // 2 minutes — table can grow large; allow for bulk deletes

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        logger.info('Starting entity views purge job', {
            dryRun,
            retentionDays: ENTITY_VIEWS_RETENTION_DAYS,
            startedAt: startedAt.toISOString()
        });

        if (dryRun) {
            logger.info('Dry run mode - skipping actual purge');
            return {
                success: true,
                message: 'Dry run - no records purged',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }

        try {
            // Lazy import keeps the singleton out of the module top-level, preventing
            // Vitest fork contamination when tests partially mock @repo/db.
            const {
                entityViewModel,
                partnerLogoClickModel,
                entityInteractionModel,
                entityFavoriteActivityModel
            } = await import('@repo/db');
            // Unbounded deletes over telemetry tables: each gets a transaction-local
            // statement budget instead of the pool's 30s HTTP cap (HOS-2781).
            const { withStatementBudget } = await import('../statement-budget.js');
            const budgeted = <T>(run: (tx: StatementBudgetTx) => Promise<T>) =>
                withStatementBudget({
                    budgetMs: JOB_TIMEOUT_MS,
                    deadlineAt: ctx.deadlineAt,
                    signal: ctx.signal,
                    run
                });

            const deleted = await budgeted((tx) =>
                entityViewModel.purgeOlderThan({ days: ENTITY_VIEWS_RETENTION_DAYS }, tx)
            );

            // `partner_logo_clicks` is purged HERE, on the same horizon, rather
            // than by a second cron (HOS-1063 A-3). It carries the same
            // `visitor_hash` fingerprint and therefore the same data-minimisation
            // obligation, and two crons on the same horizon are two things that
            // can fall out of step. What survives the purge is the monthly
            // rollup, which is exactly why that rollup had to ship with the
            // counting rather than after it.
            const deletedClicks = await budgeted((tx) =>
                partnerLogoClickModel.purgeOlderThan({ days: ENTITY_VIEWS_RETENTION_DAYS }, tx)
            );

            // `entity_interactions` (HOS-2256) rides the same cron and horizon for
            // the same reason: one more `visitor_hash` fingerprint, one more
            // thing that must not drift out of step. Its monthly rollup
            // (`view-monthly-rollup`) runs daily at 04:10, long before any row
            // reaches the 120-day horizon. HOS-2187: the purge never goes by age
            // alone. It deletes only rows whose (entity, kind, month) is already
            // rolled up, so a rollup that did not run cannot erase the history
            // the provider contact total is built from.
            // LAST ATTEMPT (HOS-2187): finalize every closed month that still has
            // raw rows before anything is deleted, so the ceiling below only ever
            // meets rows that genuinely could not be rolled up.
            // BEST EFFORT AND BOUNDED: a rejected or slow rollup is logged and captured
            // but never skips the deletes below. The 120-day ceiling on `visitor_hash`
            // must not depend on the rollup working.
            const attemptStartedAt = Date.now();
            const remaining =
                (ctx.deadlineAt?.getTime() ?? Number.POSITIVE_INFINITY) - attemptStartedAt;
            const budgetMs = Math.max(
                0,
                Math.min(LAST_ROLLUP_ATTEMPT_MS, Math.floor(remaining / 3))
            );
            const deadlineAt = new Date(attemptStartedAt + budgetMs);
            const wallClock = timeoutAfter(budgetMs);
            const attempt = (async () => {
                if (budgetMs === 0 || ctx.signal?.aborted) {
                    throw new Error('No time left for the last rollup attempt');
                }
                const unfinalizedMonths = await entityInteractionModel.listUnfinalizedClosedMonths({
                    now: startedAt
                });
                for (const month of unfinalizedMonths) {
                    await withStatementBudget({
                        budgetMs,
                        deadlineAt,
                        signal: ctx.signal,
                        run: (tx) =>
                            entityInteractionModel.rollUpMonth({ month, now: startedAt }, tx)
                    });
                }
            })();
            // A late rejection of an abandoned attempt must not become unhandled.
            attempt.catch(() => undefined);
            try {
                await Promise.race([attempt, wallClock.promise]);
            } catch (error) {
                logger.error(
                    'Last rollup attempt before the retention ceiling failed; deleting anyway',
                    {
                        error: error instanceof Error ? error.message : String(error),
                        budgetMs
                    },
                    { capture: true }
                );
            } finally {
                wallClock.cancel();
            }
            const deletedInteractions = await budgeted((tx) =>
                entityInteractionModel.purgeOlderThan({ days: ENTITY_VIEWS_RETENTION_DAYS }, tx)
            );
            // THE CEILING: the documented 120 days on `visitor_hash` wins over
            // completeness. Whatever is still older than that has no finalized
            // rollup even after the attempt above, so it is deleted, and loudly:
            // those taps are gone from every total.
            const deletedUnrolled = await budgeted((tx) =>
                entityInteractionModel.purgeExpiredUnrolled(
                    { days: ENTITY_VIEWS_RETENTION_DAYS },
                    tx
                )
            );
            if (deletedUnrolled > 0) {
                logger.error(
                    'Retention ceiling deleted entity_interactions rows that had no finalized rollup',
                    { deletedUnrolled, retentionDays: ENTITY_VIEWS_RETENTION_DAYS },
                    { capture: true }
                );
            }

            // `entity_favorite_activity` (HOS-2187) carries a pseudonymous account
            // key, so it rides the same horizon. Its rollup runs before any row
            // gets here, for the same reason as the interactions above.
            const deletedFavorites = await budgeted((tx) =>
                entityFavoriteActivityModel.purgeOlderThan(
                    { days: ENTITY_VIEWS_RETENTION_DAYS },
                    tx
                )
            );

            const durationMs = Date.now() - startedAt.getTime();

            logger.info('Entity views purge job completed', {
                deleted,
                deletedClicks,
                deletedInteractions,
                deletedUnrolled,
                deletedFavorites,
                durationMs
            });

            return {
                success: true,
                message: `Purged ${deleted} entity_views rows ${deletedClicks} partner_logo_clicks rows ${deletedInteractions} entity_interactions rows and ${deletedFavorites} entity_favorite_activity rows older than ${ENTITY_VIEWS_RETENTION_DAYS} days`,
                processed:
                    deleted +
                    deletedClicks +
                    deletedInteractions +
                    deletedUnrolled +
                    deletedFavorites,
                errors: 0,
                durationMs,
                details: {
                    deleted,
                    deletedClicks,
                    deletedInteractions,
                    deletedUnrolled,
                    deletedFavorites,
                    retentionDays: ENTITY_VIEWS_RETENTION_DAYS
                }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const errorStack = error instanceof Error ? error.stack : undefined;

            logger.error('Entity views purge job failed', {
                error: errorMessage,
                stack: errorStack
            });

            return {
                success: false,
                message: `Entity views purge failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage, stack: errorStack }
            };
        }
    }
};
