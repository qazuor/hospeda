/**
 * Monthly view/click rollup job (HOS-1063 A-6, OQ-1).
 *
 * Writes one aggregate row per (entity, month) into
 * `entity_view_monthly_rollups` and `partner_logo_click_monthly_rollups`, and one
 * per (entity, kind, event, unit group, month) into `entity_interaction_monthly_rollups`
 * (HOS-2256), before the 120-day purge destroys the events they summarise.
 *
 * ## Why this exists at all
 *
 * `entity-views-purge.job.ts` deletes at `ENTITY_VIEWS_RETENTION_DAYS = 120` and
 * what it deletes cannot be reconstructed. Without a rollup, the question "how
 * did last season go?" has no answer, forever — and the decision to have no
 * answer would have been made by a cron rather than by the owner (R-4). The
 * rollup is the cheapest way to keep that choice open. Whether the panel ever
 * renders a per-month view is a UI decision that can be made at any time
 * PRECISELY BECAUSE this job kept the data: the UI is reversible, the deletion
 * is not.
 *
 * ## Why it rolls up TWO months, not one
 *
 * The obvious implementation rolls up "last month" on the 1st. That is one
 * missed run away from a permanent hole, because next month's run does not look
 * back far enough to notice. So each run rewrites BOTH the previous month and
 * the current month-to-date. Rewriting is safe: both writers are
 * `INSERT … ON CONFLICT DO UPDATE` keyed on (entity, month), so a re-run
 * CORRECTS a month instead of doubling it.
 *
 * That also makes the current month readable while it is still in progress,
 * which costs nothing extra and removes the "the newest month is missing until
 * the 1st" edge the panel would otherwise have to explain.
 *
 * ## Why it runs on the 1st AND daily
 *
 * Daily at 04:10 Buenos Aires time — inside the off-peak maintenance band, after the 03:30
 * purge. A month can only be rolled up while its rows still exist, and the purge
 * is the thing that removes them; running daily means the longest a month can go
 * un-summarised is one day, against a 120-day horizon. A monthly schedule would
 * make a single failed run at the wrong moment unrecoverable, which is the exact
 * failure mode the job exists to prevent.
 *
 * @module cron/jobs/view-monthly-rollup
 */

import type { StatementBudgetTx } from '../statement-budget.js';
import type { CronJobDefinition } from '../types.js';

/** Whole-job budget; each bulk statement may use all of it (HOS-2781). */
const JOB_TIMEOUT_MS = 120_000;

/**
 * Returns the first instant of the month `monthsAgo` months before `from`.
 *
 * Built with `Date.UTC` rather than by mutating a `Date`: `setMonth` on the 31st
 * of a month rolls forward into the next one (31 March minus one month is 3
 * March, not February), which would silently roll up the wrong month on seven
 * days of the year.
 */
function monthAnchor({ from, monthsAgo }: { from: Date; monthsAgo: number }): Date {
    return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - monthsAgo, 1, 12, 0, 0));
}

/**
 * Monthly rollup job definition.
 *
 * Schedule: daily at 04:10 Buenos Aires time (after the 03:30 purge, inside the maintenance band).
 */
export const viewMonthlyRollupJob: CronJobDefinition = {
    name: 'view-monthly-rollup',
    description:
        'Aggregate entity_views, partner_logo_clicks and entity_interactions into their monthly rollups, so the 120-day purge does not destroy history',
    schedule: '10 4 * * *',
    enabled: true,
    timeoutMs: JOB_TIMEOUT_MS,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        const months = [
            monthAnchor({ from: startedAt, monthsAgo: 1 }),
            monthAnchor({ from: startedAt, monthsAgo: 0 })
        ];

        logger.info('Starting monthly view rollup job', {
            dryRun,
            months: months.map((m) => m.toISOString()),
            startedAt: startedAt.toISOString()
        });

        if (dryRun) {
            logger.info('Dry run mode - skipping actual rollup');
            return {
                success: true,
                message: 'Dry run - no rollups written',
                processed: 0,
                errors: 0,
                durationMs: Date.now() - startedAt.getTime(),
                details: { dryRun: true }
            };
        }

        try {
            // Lazy import keeps the singletons out of the module top-level,
            // preventing Vitest fork contamination when tests mock @repo/db.
            const {
                entityViewModel,
                partnerLogoClickModel,
                entityInteractionModel,
                entityFavoriteActivityModel
            } = await import('@repo/db');

            let viewRows = 0;
            let clickRows = 0;
            let interactionRows = 0;
            let favoriteRows = 0;

            // Each month-wide aggregation may outlive the pool's 30s statement cap, so it
            // gets its own transaction-local budget, bounded by the job's (HOS-2781).
            const { withStatementBudget } = await import('../statement-budget.js');
            const budgeted = <T>(run: (tx: StatementBudgetTx) => Promise<T>) =>
                withStatementBudget({
                    budgetMs: JOB_TIMEOUT_MS,
                    deadlineAt: ctx.deadlineAt,
                    signal: ctx.signal,
                    run
                });

            for (const month of months) {
                viewRows += await budgeted((tx) => entityViewModel.rollUpMonth({ month }, tx));
                clickRows += await budgeted((tx) =>
                    partnerLogoClickModel.rollUpMonth({ month }, tx)
                );
                interactionRows += await budgeted((tx) =>
                    entityInteractionModel.rollUpMonth({ month, now: startedAt }, tx)
                );
                // HOS-2187: favorite activity rides the same rollup before its purge.
                favoriteRows += await budgeted((tx) =>
                    entityFavoriteActivityModel.rollUpMonth({ month }, tx)
                );
            }

            // HOS-2187 CATCH-UP: finalize ANY closed month that still has raw interaction
            // rows without a finalized rollup, not just the previous one. A cron that was
            // down for days, or a month first written mid-month, would otherwise leave
            // history that only the retention ceiling could remove. Months already
            // handled above are skipped (they were just rewritten).
            const handled = new Set(months.map((m) => m.toISOString().slice(0, 7)));
            const catchUpMonths = (
                await entityInteractionModel.listUnfinalizedClosedMonths({ now: startedAt })
            ).filter((m) => !handled.has(m.toISOString().slice(0, 7)));
            for (const month of catchUpMonths) {
                interactionRows += await budgeted((tx) =>
                    entityInteractionModel.rollUpMonth({ month, now: startedAt }, tx)
                );
            }

            const durationMs = Date.now() - startedAt.getTime();
            const processed = viewRows + clickRows + interactionRows + favoriteRows;

            logger.info('Monthly view rollup job completed', {
                viewRows,
                clickRows,
                interactionRows,
                favoriteRows,
                durationMs
            });

            return {
                success: true,
                message: `Rolled up ${viewRows} entity-view rows ${clickRows} logo-click rows ${interactionRows} interaction rows and ${favoriteRows} favorite-activity rows across ${months.length} months`,
                processed,
                errors: 0,
                durationMs,
                details: {
                    viewRows,
                    clickRows,
                    interactionRows,
                    favoriteRows,
                    catchUpMonths: catchUpMonths.map((m) => m.toISOString().slice(0, 7)),
                    months: months.map((m) => m.toISOString())
                }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const errorStack = error instanceof Error ? error.stack : undefined;

            logger.error('Monthly view rollup job failed', {
                error: errorMessage,
                stack: errorStack
            });

            return {
                success: false,
                message: `Monthly view rollup failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage, stack: errorStack }
            };
        }
    }
};
