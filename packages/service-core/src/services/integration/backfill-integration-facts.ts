import { and, asc, type DrizzleClient, domainEvent, eq, gte, inArray, lt, sql } from '@repo/db';
import { INTEGRATION_CAPTURED_TABLES, TrialStatusEnum } from '@repo/schemas';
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

/** A captured side: the key and watched columns of one row. */
type CapturedRow = Readonly<Record<string, unknown>>;

/** One synthetic fact, plus the instant a backfill status bridge of its row is dated with. */
export interface IntegrationBackfillFact {
    readonly fact: IntegrationFact;
    /** The row's `updated_at`, for the `…:backfill` status event; null when not needed. */
    readonly changedAt: Date | null;
}

/** How one source turns a current row into one synthetic fact. */
interface BackfillSource {
    readonly table: IntegrationBackfillTable;
    readonly op: 'INSERT' | 'UPDATE';
    /** Constant SQL filter over alias `t`. */
    readonly where?: string;
    /** Constant SQL expression over alias `t`: the fact's `capturedAt`. */
    readonly at: string;
    /** Constant SQL expression over alias `t`: the row's last change, when a bridge may need it. */
    readonly changedAt?: string;
    /** Builds `old` / `new` from the current captured row; default: INSERT of the row as is. */
    readonly shape?: (row: CapturedRow) => {
        readonly old: CapturedRow | null;
        readonly next: CapturedRow;
    };
}

const SOURCES: readonly BackfillSource[] = [
    { table: 'users', op: 'INSERT', at: 't.created_at' },
    { table: 'accommodations', op: 'INSERT', at: 't.created_at', changedAt: 't.updated_at' },
    { table: 'venues', op: 'INSERT', at: 't.created_at', changedAt: 't.updated_at' },
    { table: 'experiences', op: 'INSERT', at: 't.created_at', changedAt: 't.updated_at' },
    { table: 'partners', op: 'INSERT', at: 't.created_at', changedAt: 't.updated_at' },
    {
        table: 'trial',
        op: 'INSERT',
        where: 't.started_at IS NOT NULL',
        at: 't.started_at',
        shape: (row) => ({ old: null, next: { ...row, status: TrialStatusEnum.TRIAL_ACTIVE } })
    },
    {
        table: 'trial',
        op: 'UPDATE',
        where: `t.started_at IS NOT NULL AND t.status IN ('${TrialStatusEnum.TRIAL_EXPIRED}', '${TrialStatusEnum.TRIAL_CONVERTED}')`,
        // A conversion stores no instant of its own: `updated_at` is the closest stored one.
        at: 't.updated_at',
        shape: (row) => ({ old: { ...row, status: TrialStatusEnum.TRIAL_ACTIVE }, next: row })
    },
    { table: 'subscription', op: 'INSERT', at: 't.created_at', changedAt: 't.updated_at' },
    {
        table: 'subscription',
        op: 'UPDATE',
        where: 't.succeeded_by_id IS NOT NULL AND t.succeeded_at IS NOT NULL',
        at: 't.succeeded_at',
        shape: (row) => ({
            old: { ...row, succeeded_by_id: null, succeeded_at: null },
            next: row
        })
    },
    { table: 'covered_period', op: 'INSERT', at: 't.credited_at' },
    {
        table: 'refund',
        op: 'INSERT',
        where: "t.status = 'EXECUTED' AND t.executed_at IS NOT NULL",
        at: 't.executed_at'
    },
    {
        table: 'reconciliation_mark_payment',
        op: 'INSERT',
        where: "EXISTS (SELECT 1 FROM reconciliation_mark m WHERE m.id = t.mark_id AND m.reason = 'CONTRACARGO')",
        at: 't.hung_at'
    },
    {
        table: 'reconciliation_mark',
        op: 'INSERT',
        where: "t.reason = 'CONTRACARGO' AND t.addon_instance_id IS NOT NULL",
        at: 't.placed_at'
    },
    {
        table: 'reconciliation_mark',
        op: 'UPDATE',
        where: "t.reason = 'CONTRACARGO' AND t.chargeback_outcome = 'REVERSED' AND t.lifted_at IS NOT NULL",
        at: 't.lifted_at',
        shape: (row) => ({ old: { ...row, chargeback_outcome: null }, next: row })
    }
];

/** Only lowercase SQL identifiers ever reach the raw column array. */
const IDENTIFIER = /^[a-z_]+$/;

/** The `ARRAY['a','b']::text[]` of a table's captured columns, as the trigger copies them. */
function capturedColumnsSql(table: IntegrationBackfillTable) {
    const spec = INTEGRATION_CAPTURED_TABLES[table];
    const columns = [...spec.keys, ...spec.watched];
    for (const column of columns) {
        if (!IDENTIFIER.test(column)) throw new Error(`unexpected captured column ${column}`);
    }
    return sql.raw(`ARRAY[${columns.map((column) => `'${column}'`).join(', ')}]::text[]`);
}

/** A timestamp read through raw SQL: node-postgres may hand back a Date or a string. */
function toDate(value: unknown): Date | null {
    if (value instanceof Date) return value;
    if (typeof value !== 'string') return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

/** The current captured rows of one source, filtered by the restriction when given. */
/** The WHERE terms of one source: its own filter, the restriction and the window. */
function sourceFilters(input: {
    readonly source: BackfillSource;
    readonly ids?: readonly string[];
    readonly window?: IntegrationBackfillWindow;
}) {
    const at = sql.raw(input.source.at);
    return [
        input.source.where ? sql.raw(`(${input.source.where})`) : sql`true`,
        input.ids
            ? sql`t.id::text IN (${sql.join(
                  input.ids.map((id) => sql`${id}`),
                  sql`, `
              )})`
            : sql`true`,
        input.window?.from ? sql`${at} >= ${input.window.from}` : sql`true`,
        input.window?.until ? sql`${at} < ${input.window.until}` : sql`true`
    ];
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

/** One entry of a domain event's `changes`. */
interface EventChange {
    readonly field: string;
    readonly old?: unknown;
    readonly new?: unknown;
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
/** The S38 events a backfill reads, optionally restricted and windowed. */
function scheduledChangeFilter(input: {
    readonly subscriptionIds?: readonly string[];
    readonly window?: IntegrationBackfillWindow;
}) {
    return and(
        eq(domainEvent.entityType, 'subscription'),
        eq(domainEvent.eventType, 'subscription.scheduled_change_applied'),
        input.subscriptionIds
            ? inArray(domainEvent.entityId, [...input.subscriptionIds])
            : undefined,
        input.window?.from ? gte(domainEvent.occurredAt, input.window.from) : undefined,
        input.window?.until ? lt(domainEvent.occurredAt, input.window.until) : undefined
    );
}

async function readScheduledChangeFacts(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionIds?: readonly string[];
    readonly window?: IntegrationBackfillWindow;
}): Promise<readonly IntegrationBackfillFact[]> {
    if (input.subscriptionIds?.length === 0) return [];
    const events = await input.tx
        .select({
            entityId: domainEvent.entityId,
            occurredAt: domainEvent.occurredAt,
            changes: domainEvent.changes
        })
        .from(domainEvent)
        .where(scheduledChangeFilter(input))
        .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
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
    for (const source of SOURCES) {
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

/**
 * The `capturedAt` of every synthetic fact a backfill would build, without reading the
 * rows themselves: what the chunked backfill plans its windows over.
 *
 * @param input - `{ tx, restrictTo }`, as for {@link buildIntegrationBackfillFacts}.
 * @returns The instants, in no particular order.
 */
export async function readIntegrationBackfillInstants(input: {
    readonly tx: DrizzleClient;
    readonly restrictTo?: IntegrationBackfillRestriction;
}): Promise<readonly Date[]> {
    const instants: Date[] = [];
    for (const source of SOURCES) {
        const ids = input.restrictTo ? (input.restrictTo[source.table] ?? []) : undefined;
        if (ids?.length === 0) continue;
        const result = await input.tx.execute<{ at: Date | string | null }>(sql`
            SELECT ${sql.raw(source.at)} AS at
            FROM ${sql.identifier(source.table)} t
            WHERE ${sql.join(sourceFilters({ source, ids }), sql` AND `)}
        `);
        for (const row of result.rows) {
            const at = toDate(row.at);
            if (at !== null) instants.push(at);
        }
    }
    const subscriptionIds = input.restrictTo ? (input.restrictTo.subscription ?? []) : undefined;
    if (subscriptionIds?.length !== 0) {
        const events = await input.tx
            .select({ occurredAt: domainEvent.occurredAt })
            .from(domainEvent)
            .where(scheduledChangeFilter({ subscriptionIds }));
        for (const event of events) instants.push(event.occurredAt);
    }
    return instants;
}
