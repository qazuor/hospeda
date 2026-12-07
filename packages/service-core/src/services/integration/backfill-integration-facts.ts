import { asc, type DrizzleClient, domainEvent, sql } from '@repo/db';
import { appliedChangeEffectiveAt } from '../billing/reconciliation/sweep/comparisons/applied-change-anchor';
import {
    type BackfillSource,
    type CapturedRow,
    capturedColumnsSql,
    type EventChange,
    INTEGRATION_BACKFILL_SOURCES,
    inWindow,
    scheduledChangeFilter,
    sourceFilters,
    toDate
} from './backfill-integration-sources';
import type { IntegrationFact } from './integration-translator.types';

/**
 * Synthetic facts of the historical backfill (HOS-2780 spec 7.11; D-10, D-14, D-16).
 *
 * The backfill builds, from the current rows and the recorded history, the facts the
 * capture trigger would have written, and hands them to the SAME translators: there is
 * no second payload implementation. Each synthetic fact carries exactly the columns the
 * trigger copies (`INTEGRATION_CAPTURED_TABLES` keys + watched), read with the same
 * `to_jsonb(row) -> column` expression the trigger uses, so a translator cannot tell
 * one from a captured fact.
 *
 * Sources (one synthetic fact per row or recorded change):
 * - INSERT of every user, listing (accommodation, venue, experience, partner),
 *   subscription (terminated ones included), covered period (a released one also
 *   yields its `payment.released`), executed refund, and `CONTRACARGO` payment hung on
 *   a mark (plus the one-time addon chargeback mark, which hangs none);
 * - a trial's INSERT as it started (`TRIAL_ACTIVE`; every trial row is born active)
 *   and, for an ended one, its end;
 * - each closed succession (S18): the predecessor's UPDATE that set `succeeded_by_id`,
 *   dated by its stored `succeeded_at` (D-14);
 * - each recorded `subscription.scheduled_change_applied` (S38) event: the UPDATE of
 *   the pair it applied, with the event's recorded `txid` as the fact's (D-16), so
 *   `readAppliedChange` resolves it to that very event;
 * - each `CONTRACARGO` mark lifted as `REVERSED`.
 *
 * What was never recorded (past statuses between creation and now, past field values,
 * trial extensions) is not invented.
 *
 * Each source is dated (its window instant, `at`) with the SAME instant its translator
 * gives the earliest event it yields: an expired trial's end at `ends_at`, an S38 change
 * at its recorded `effective_at`. The chunked backfill writes a chunk's events after
 * every earlier chunk's, so a source dated later than its event would land it with a
 * higher `seq` than events that occurred after it (AC-19 order). Events dated LATER than
 * their source (a covered period's release) are held for their own chunk.
 */

/** Id of every synthetic fact: above any real fact, so a price "as of" it is the live one. */
export const INTEGRATION_BACKFILL_FACT_ID = Number.MAX_SAFE_INTEGER;

/**
 * `txid` of a synthetic fact that has no recorded transaction. No real transaction has
 * id 0, so an S38 lookup with it only falls back to events written before D-16.
 */
export const INTEGRATION_BACKFILL_TXID = '0';

/** Captured tables the backfill reads rows of. */
export const INTEGRATION_BACKFILL_TABLES = [
    'users',
    'accommodations',
    'venues',
    'experiences',
    'partners',
    'trial',
    'subscription',
    'covered_period',
    'refund',
    'reconciliation_mark',
    'reconciliation_mark_payment'
] as const;

/** One table the backfill reads. */
export type IntegrationBackfillTable = (typeof INTEGRATION_BACKFILL_TABLES)[number];

/**
 * Restricts a backfill to these row ids per table; a table left out reads nothing. For
 * replaying one entity and for tests that share a database. Without it every row is read.
 */
export type IntegrationBackfillRestriction = Readonly<
    Partial<Record<IntegrationBackfillTable, readonly string[]>>
>;

/**
 * A half-open time window `[from, until)` over a synthetic fact's `capturedAt`; an
 * absent bound is open. The chunked backfill reads one window per transaction.
 */
export interface IntegrationBackfillWindow {
    readonly from?: Date;
    readonly until?: Date;
}

/** One synthetic fact, plus the instant a backfill status bridge of its row is dated with. */
export interface IntegrationBackfillFact {
    readonly fact: IntegrationFact;
    /** The row's `updated_at`, for the `…:backfill` status event; null when not needed. */
    readonly changedAt: Date | null;
}

async function readSourceRows(input: {
    readonly tx: DrizzleClient;
    readonly source: BackfillSource;
    readonly ids?: readonly string[];
    readonly window?: IntegrationBackfillWindow;
}): Promise<
    ReadonlyArray<{
        readonly rowId: string;
        readonly row: CapturedRow;
        readonly at: Date;
        readonly changedAt: Date | null;
    }>
> {
    const { source } = input;
    if (input.ids?.length === 0) return [];
    const filters = sourceFilters(input);
    const result = await input.tx.execute<{
        row_id: string;
        captured: CapturedRow;
        at: Date | string | null;
        changed_at: Date | string | null;
    }>(sql`
        SELECT t.id::text AS row_id,
               (SELECT jsonb_object_agg(c, to_jsonb(t) -> c)
                FROM unnest(${capturedColumnsSql(source.table)}) AS c) AS captured,
               ${sql.raw(source.at)} AS at,
               ${sql.raw(source.changedAt ?? 'NULL::timestamptz')} AS changed_at
        FROM ${sql.identifier(source.table)} t
        WHERE ${sql.join(filters, sql` AND `)}
        ORDER BY t.id
    `);
    const rows = [];
    for (const row of result.rows) {
        const at = toDate(row.at);
        if (at === null) continue;
        rows.push({ rowId: row.row_id, row: row.captured, at, changedAt: toDate(row.changed_at) });
    }
    return rows;
}

/** A string side of one change, or null. */
function changeValue(
    changes: readonly EventChange[],
    field: string,
    side: 'old' | 'new'
): string | null {
    const value = changes.find((change) => change.field === field)?.[side];
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * One synthetic UPDATE per recorded S38 event (D-16): the subscription's current row
 * with the event's `old` pair on one side and its `new` pair on the other. Everything
 * else is equal on both sides, so the translator emits only the plan change. The
 * fact's `txid` is the event's recorded one, or {@link INTEGRATION_BACKFILL_TXID} for
 * an event written before D-16 (which then resolves only when it is the sole one onto
 * its pair, else `APPLIED_CHANGE_AMBIGUOUS`).
 */
async function readScheduledChangeFacts(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionIds?: readonly string[];
    readonly window?: IntegrationBackfillWindow;
}): Promise<readonly IntegrationBackfillFact[]> {
    if (input.subscriptionIds?.length === 0) return [];
    const recorded = await input.tx
        .select({
            entityId: domainEvent.entityId,
            occurredAt: domainEvent.occurredAt,
            changes: domainEvent.changes
        })
        .from(domainEvent)
        .where(scheduledChangeFilter(input))
        .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
    // Windowed on the instant the translator dates the change with (`effective_at`),
    // never on `occurred_at`: S38 may apply a change well after it took effect.
    const events = recorded.filter((event) =>
        inWindow(
            appliedChangeEffectiveAt({
                occurredAt: event.occurredAt,
                changes: (event.changes ?? []) as readonly EventChange[]
            }),
            input.window
        )
    );
    if (events.length === 0) return [];
    const ids = [...new Set(events.map((event) => event.entityId))];
    const rows = await readSourceRows({
        tx: input.tx,
        source: { table: 'subscription', op: 'UPDATE', at: 't.created_at' },
        ids
    });
    const byId = new Map(rows.map((row) => [row.rowId, row.row]));
    const facts: IntegrationBackfillFact[] = [];
    for (const event of events) {
        const row = byId.get(event.entityId);
        const changes = (event.changes ?? []) as readonly EventChange[];
        const from = {
            plan_version_id: changeValue(changes, 'plan_version_id', 'old'),
            billing_option_id: changeValue(changes, 'billing_option_id', 'old')
        };
        const to = {
            plan_version_id: changeValue(changes, 'plan_version_id', 'new'),
            billing_option_id: changeValue(changes, 'billing_option_id', 'new')
        };
        if (!row || !from.plan_version_id || !from.billing_option_id) continue;
        if (!to.plan_version_id || !to.billing_option_id) continue;
        facts.push({
            fact: {
                id: INTEGRATION_BACKFILL_FACT_ID,
                txid: changeValue(changes, 'txid', 'new') ?? INTEGRATION_BACKFILL_TXID,
                tableName: 'subscription',
                op: 'UPDATE',
                rowId: event.entityId,
                old: { ...row, ...from },
                new: { ...row, ...to },
                capturedAt: event.occurredAt
            },
            changedAt: null
        });
    }
    return facts;
}

/**
 * Builds every synthetic fact of a backfill from the current rows and the recorded
 * history (see the module header for the sources).
 *
 * @param input - `{ tx, restrictTo, window }`: the transaction to read in, an optional
 *   per-table restriction (a table left out reads nothing) and an optional window
 *   over each fact's `capturedAt`.
 * @returns The synthetic facts, in source order (the caller orders the events).
 */
export async function buildIntegrationBackfillFacts(input: {
    readonly tx: DrizzleClient;
    readonly restrictTo?: IntegrationBackfillRestriction;
    readonly window?: IntegrationBackfillWindow;
}): Promise<readonly IntegrationBackfillFact[]> {
    const facts: IntegrationBackfillFact[] = [];
    for (const source of INTEGRATION_BACKFILL_SOURCES) {
        const ids = input.restrictTo ? (input.restrictTo[source.table] ?? []) : undefined;
        const rows = await readSourceRows({ tx: input.tx, source, ids, window: input.window });
        for (const { rowId, row, at, changedAt } of rows) {
            const { old, next } = source.shape
                ? source.shape(row)
                : { old: null as CapturedRow | null, next: row };
            facts.push({
                fact: {
                    id: INTEGRATION_BACKFILL_FACT_ID,
                    txid: INTEGRATION_BACKFILL_TXID,
                    tableName: source.table,
                    op: source.op,
                    rowId,
                    old,
                    new: next,
                    capturedAt: at
                },
                changedAt
            });
        }
    }
    const subscriptionIds = input.restrictTo ? (input.restrictTo.subscription ?? []) : undefined;
    facts.push(
        ...(await readScheduledChangeFacts({
            tx: input.tx,
            subscriptionIds,
            window: input.window
        }))
    );
    return facts;
}
