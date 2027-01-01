import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    asc,
    eq,
    getDb,
    gte,
    inArray,
    lt,
    lte,
    sql,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { VerticalEnumSchema } from '@repo/schemas';
import { z } from 'zod';
import type { CoverageNotices } from '../payment/payment-ports.js';
import {
    type ApplyScheduledChangeResult,
    applyScheduledChangeInTx
} from './apply-scheduled-change.service.js';
import {
    recordScheduledChangeFailure,
    SCHEDULED_CHANGE_MAX_ATTEMPTS
} from './scheduled-change-attempts.js';
import { applyKeepSelection, type SurplusStep } from './scheduled-change-surplus-step.js';

const logger = createLogger('apply-due-scheduled-changes');
const inputSchema = z.strictObject({ limit: z.number().int().min(1).max(1000) });
const LIVE_STATUSES = ['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'] as const;

/** One keyset page row: the queue id, its subscription, its date, and the exact `effective_at` text. */
interface DuePageRow {
    readonly id: string;
    readonly subscriptionId: string;
    readonly effectiveAt: Date;
    readonly cursorAt: string;
}

/**
 * Applies what the owner chose to keep and emits the S38 coverage notice, after commit. A failure
 * of either one is a warning.
 *
 * @param input.afterKeepStep - Runs between both, for a caller with a notice of its own: whoever
 *   listens to a notice recalculates without the owner's choice, so the choice goes first
 */
export async function finishAppliedScheduledChange(input: {
    readonly applied: Extract<ApplyScheduledChangeResult, { outcome: 'APPLIED' }>;
    readonly ports: {
        readonly coverageNotices: CoverageNotices;
        readonly surplusStep?: SurplusStep;
    };
    readonly afterKeepStep?: () => Promise<void>;
}): Promise<{ readonly warnings: readonly string[] }> {
    const { applied } = input;
    const warnings: string[] = [];
    const vertical = VerticalEnumSchema.safeParse(applied.vertical);
    if (!vertical.success) {
        logger.error(
            { subscriptionId: applied.subscriptionId, vertical: applied.vertical },
            'Coverage notice subject is invalid after S38 commit'
        );
        return { warnings: ['COVERAGE_NOTICE_FAILED'] };
    }
    const { warning } = await applyKeepSelection({
        subscriptionId: applied.subscriptionId,
        userId: applied.userId,
        vertical: vertical.data,
        keepSelection: applied.keepSelection,
        surplusStep: input.ports.surplusStep
    });
    if (warning) warnings.push(warning);
    await input.afterKeepStep?.();
    try {
        await input.ports.coverageNotices.emitCoverageChanged({
            userId: applied.userId,
            vertical: vertical.data,
            sourceType: 'SUBSCRIPTION',
            change: 'CHANGED'
        });
        return { warnings };
    } catch (error) {
        logger.error(
            { subscriptionId: applied.subscriptionId, error },
            'Coverage changed notice failed after scheduled change commit'
        );
        warnings.push('COVERAGE_NOTICE_FAILED');
        return { warnings };
    }
}

/**
 * Applies due S38 queue entries, committing each subscription independently.
 * `limit` is the keyset page size, not a cap: the run walks every due row.
 */
export async function applyDueScheduledChanges(
    input: { readonly limit: number },
    ports: {
        readonly clock: Clock;
        readonly coverageNotices: CoverageNotices;
        readonly surplusStep?: SurplusStep;
    }
): Promise<{
    readonly applied: number;
    readonly waiting: number;
    readonly notApplicable: number;
    readonly failed: number;
    readonly exhausted: number;
    readonly warnings: readonly string[];
    readonly results: readonly {
        readonly subscriptionId: string;
        readonly outcome: 'APPLIED' | 'NOT_APPLICABLE' | 'FAILED' | 'EXHAUSTED';
        readonly reason?: string;
        readonly attemptCount?: number;
    }[];
}> {
    const { limit } = inputSchema.parse(input);
    const now = ports.clock.now();
    const db = getDb();
    const waitingRows = await db
        .select({ subscriptionId: subscriptions.id, status: subscriptions.status })
        .from(subscriptionScheduledChanges)
        .innerJoin(subscriptions, eq(subscriptions.id, subscriptionScheduledChanges.subscriptionId))
        .where(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, ['PAUSED', 'SUSPENDED']),
                lte(subscriptionScheduledChanges.effectiveAt, now)
            )
        );
    const results: {
        subscriptionId: string;
        outcome: 'APPLIED' | 'NOT_APPLICABLE' | 'FAILED' | 'EXHAUSTED';
        reason?: string;
        attemptCount?: number;
    }[] = waitingRows.map((row) => ({
        subscriptionId: row.subscriptionId,
        outcome: 'NOT_APPLICABLE',
        reason: row.status === 'PAUSED' ? 'WAITS_PAUSED' : 'WAITS_SUSPENDED'
    }));
    const exhaustedRows = await db
        .select({
            subscriptionId: subscriptionScheduledChanges.subscriptionId,
            attemptCount: subscriptionScheduledChanges.attemptCount
        })
        .from(subscriptionScheduledChanges)
        .innerJoin(subscriptions, eq(subscriptions.id, subscriptionScheduledChanges.subscriptionId))
        .where(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, [...LIVE_STATUSES]),
                lte(subscriptionScheduledChanges.effectiveAt, now),
                gte(subscriptionScheduledChanges.attemptCount, SCHEDULED_CHANGE_MAX_ATTEMPTS)
            )
        );
    for (const row of exhaustedRows) {
        results.push({
            subscriptionId: row.subscriptionId,
            outcome: 'EXHAUSTED',
            attemptCount: row.attemptCount
        });
    }
    const summary = {
        applied: 0,
        waiting: waitingRows.length,
        notApplicable: 0,
        failed: 0,
        exhausted: exhaustedRows.length,
        warnings: [] as string[],
        results
    };
    const visited = new Set<string>();
    let cursor: { readonly at: string; readonly id: string } | null = null;
    while (true) {
        const page: readonly DuePageRow[] = await db
            .select({
                id: subscriptionScheduledChanges.id,
                subscriptionId: subscriptions.id,
                effectiveAt: subscriptionScheduledChanges.effectiveAt,
                cursorAt: sql<string>`${subscriptionScheduledChanges.effectiveAt}::text`
            })
            .from(subscriptionScheduledChanges)
            .innerJoin(
                subscriptions,
                eq(subscriptions.id, subscriptionScheduledChanges.subscriptionId)
            )
            .where(
                and(
                    eq(subscriptions.class, 'PRINCIPAL'),
                    inArray(subscriptions.status, [...LIVE_STATUSES]),
                    lte(subscriptionScheduledChanges.effectiveAt, now),
                    lt(subscriptionScheduledChanges.attemptCount, SCHEDULED_CHANGE_MAX_ATTEMPTS),
                    cursor
                        ? sql`(${subscriptionScheduledChanges.effectiveAt}, ${subscriptionScheduledChanges.id}) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
                        : undefined
                )
            )
            .orderBy(
                asc(subscriptionScheduledChanges.effectiveAt),
                asc(subscriptionScheduledChanges.id)
            )
            .limit(limit);
        if (page.length === 0) break;
        const last: DuePageRow | undefined = page[page.length - 1];
        if (!last) break;
        const nextCursor = { at: last.cursorAt, id: last.id };
        // The keyset cursor is taken from the last row of every page, so it normally
        // advances. It only stands still when the page repeats the previous last row,
        // which would replay the same page forever; that is the sole case worth stopping
        // for. A page whose rows are all already visited still advances and must keep
        // walking, because due rows can still sit behind it.
        if (cursor && cursor.at === nextCursor.at && cursor.id === nextCursor.id) {
            logger.warn(
                { limit, cursorAt: nextCursor.at, cursorId: nextCursor.id },
                'Scheduled change page did not advance the keyset cursor; stopping to avoid a replay loop'
            );
            break;
        }
        cursor = nextCursor;
        for (const row of page) {
            // The queue holds one row per subscription, but a client can replace it mid-run
            // (DELETE + INSERT, new id, possibly a later effective_at). Visit each once.
            if (visited.has(row.subscriptionId)) continue;
            visited.add(row.subscriptionId);
            try {
                const result = await db.transaction((tx) =>
                    applyScheduledChangeInTx({ subscriptionId: row.subscriptionId, now, tx })
                );
                summary.results.push({
                    subscriptionId: row.subscriptionId,
                    outcome: result.outcome,
                    ...(result.outcome === 'NOT_APPLICABLE' ? { reason: result.reason } : {})
                });
                if (result.outcome === 'NOT_APPLICABLE') {
                    if (result.reason === 'WAITS_PAUSED' || result.reason === 'WAITS_SUSPENDED')
                        summary.waiting++;
                    else summary.notApplicable++;
                    continue;
                }
                summary.applied++;
                const finished = await finishAppliedScheduledChange({ applied: result, ports });
                summary.warnings.push(...finished.warnings);
            } catch (error) {
                summary.failed++;
                summary.results.push({ subscriptionId: row.subscriptionId, outcome: 'FAILED' });
                logger.error(
                    { subscriptionId: row.subscriptionId, error },
                    'Scheduled change row failed; continuing batch'
                );
                await recordScheduledChangeFailure({
                    scheduledChangeId: row.id,
                    subscriptionId: row.subscriptionId,
                    effectiveAt: row.effectiveAt,
                    now,
                    error
                });
            }
        }
        if (page.length < limit) break;
    }
    return summary;
}
