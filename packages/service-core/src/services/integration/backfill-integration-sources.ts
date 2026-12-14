import { and, type DrizzleClient, domainEvent, eq, inArray, sql } from '@repo/db';
import { INTEGRATION_CAPTURED_TABLES, TrialStatusEnum } from '@repo/schemas';
import { appliedChangeEffectiveAt } from '../billing/reconciliation/sweep/comparisons/applied-change-anchor';
import type {
    IntegrationBackfillRestriction,
    IntegrationBackfillTable,
    IntegrationBackfillWindow
} from './backfill-integration-facts';

/**
 * The sources of the historical backfill (HOS-2780 spec 7.11, AC-19): which rows each
 * synthetic fact comes from, the instant it is windowed at, and the cheap reads over
 * them (their instants, their count) that do not build the facts.
 * `backfill-integration-facts.ts` builds the facts from them.
 */

/** A captured side: the key and watched columns of one row. */
export type CapturedRow = Readonly<Record<string, unknown>>;

/** How one source turns a current row into one synthetic fact. */
export interface BackfillSource {
    readonly table: IntegrationBackfillTable;
    readonly op: 'INSERT' | 'UPDATE';
    /** Constant SQL filter over alias `t`. */
    readonly where?: string;
    /**
     * Constant SQL expression over alias `t`: the fact's `capturedAt` and its window
     * instant. It MUST equal the `occurredAt` the translator gives the earliest event of
     * the fact (see the header of `backfill-integration-facts.ts`).
     */
    readonly at: string;
    /** Constant SQL expression over alias `t`: the row's last change, when a bridge may need it. */
    readonly changedAt?: string;
    /** Builds `old` / `new` from the current captured row; default: INSERT of the row as is. */
    readonly shape?: (row: CapturedRow) => {
        readonly old: CapturedRow | null;
        readonly next: CapturedRow;
    };
}

/**
 * The backfill sources, in the order their facts are built. Each `at` is the instant
 * the translator dates the source's earliest event with (see
 * `backfill-integration-facts.ts`).
 */
export const INTEGRATION_BACKFILL_SOURCES: readonly BackfillSource[] = [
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
        // As translate-trial-fact.ts dates `trial.ended`: an expiry at `ends_at` (the
        // instant the trial actually ended, falling back to the capture instant), a
        // conversion at the capture instant, for which `updated_at` is the closest
        // stored one.
        at: `CASE WHEN t.status = '${TrialStatusEnum.TRIAL_EXPIRED}' THEN coalesce(t.ends_at, t.updated_at) ELSE t.updated_at END`,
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
export function capturedColumnsSql(table: IntegrationBackfillTable) {
    const spec = INTEGRATION_CAPTURED_TABLES[table];
    const columns = [...spec.keys, ...spec.watched];
    for (const column of columns) {
        if (!IDENTIFIER.test(column)) throw new Error(`unexpected captured column ${column}`);
    }
    return sql.raw(`ARRAY[${columns.map((column) => `'${column}'`).join(', ')}]::text[]`);
}

/** A timestamp read through raw SQL: node-postgres may hand back a Date or a string. */
export function toDate(value: unknown): Date | null {
    if (value instanceof Date) return value;
    if (typeof value !== 'string') return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * HOS-3026: the WHERE term that drops every row owned by an internal test account
 * (`users.is_internal_account`). It calls the SAME SQL function the capture trigger
 * calls (`integration_capture_owner_is_internal`, extras 061) over the whole row, so
 * the backfill and the live capture cannot disagree on who owns a row.
 */
export function notOwnedByInternalAccount(table: IntegrationBackfillTable) {
    if (!IDENTIFIER.test(table)) throw new Error(`unexpected backfill table ${table}`);
    return sql.raw(`NOT public.integration_capture_owner_is_internal('${table}', to_jsonb(t))`);
}

/**
 * The WHERE terms of one source: its own filter, the HOS-3026 internal-account
 * exclusion, the restriction and the window.
 */
export function sourceFilters(input: {
    readonly source: BackfillSource;
    readonly ids?: readonly string[];
    readonly window?: IntegrationBackfillWindow;
}) {
    const at = sql.raw(input.source.at);
    return [
        input.source.where ? sql.raw(`(${input.source.where})`) : sql`true`,
        notOwnedByInternalAccount(input.source.table),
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

/** One entry of a domain event's `changes`. */
export interface EventChange {
    readonly field: string;
    readonly old?: unknown;
    readonly new?: unknown;
}

/**
 * The S38 events a backfill reads, optionally restricted, never those of a
 * subscription owned by an internal test account (HOS-3026). Not windowed in SQL: an
 * event's window instant is its recorded `effective_at` ({@link appliedChangeEffectiveAt}),
 * which lives inside `changes`, so the window is applied after reading.
 */
export function scheduledChangeFilter(input: { readonly subscriptionIds?: readonly string[] }) {
    return and(
        eq(domainEvent.entityType, 'subscription'),
        eq(domainEvent.eventType, 'subscription.scheduled_change_applied'),
        input.subscriptionIds
            ? inArray(domainEvent.entityId, [...input.subscriptionIds])
            : undefined,
        // HOS-3026: a subscription owned by an internal test account yields nothing.
        sql`NOT EXISTS (
            SELECT 1 FROM subscription s
            JOIN users u ON u.id = s.user_id
            WHERE s.id::text = ${domainEvent.entityId}::text AND u.is_internal_account
        )`
    );
}

/** Whether `at` falls in the half-open `window`. */
export function inWindow(at: Date, window: IntegrationBackfillWindow | undefined): boolean {
    if (window?.from && at.getTime() < window.from.getTime()) return false;
    if (window?.until && at.getTime() >= window.until.getTime()) return false;
    return true;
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
    for (const source of INTEGRATION_BACKFILL_SOURCES) {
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
            .select({ occurredAt: domainEvent.occurredAt, changes: domainEvent.changes })
            .from(domainEvent)
            .where(scheduledChangeFilter({ subscriptionIds }));
        for (const event of events) {
            instants.push(
                appliedChangeEffectiveAt({
                    occurredAt: event.occurredAt,
                    changes: (event.changes ?? []) as readonly EventChange[]
                })
            );
        }
    }
    return instants;
}

/**
 * How many source rows a backfill would read: one `count(*)` per source plus one over
 * the S38 events, never the rows themselves. What the admin route weighs a dry run by
 * before running it synchronously (a large table outlives the 100-second proxy limit).
 *
 * @param input - `{ tx, restrictTo }`, as for {@link readIntegrationBackfillInstants}.
 * @returns The number of synthetic facts the sources yield, status bridges not included.
 */
export async function countIntegrationBackfillSourceRows(input: {
    readonly tx: DrizzleClient;
    readonly restrictTo?: IntegrationBackfillRestriction;
}): Promise<number> {
    let total = 0;
    for (const source of INTEGRATION_BACKFILL_SOURCES) {
        const ids = input.restrictTo ? (input.restrictTo[source.table] ?? []) : undefined;
        if (ids?.length === 0) continue;
        const result = await input.tx.execute<{ n: number | string }>(sql`
            SELECT count(*)::bigint AS n
            FROM ${sql.identifier(source.table)} t
            WHERE ${sql.join(sourceFilters({ source, ids }), sql` AND `)}
        `);
        total += Number(result.rows[0]?.n ?? 0);
    }
    const subscriptionIds = input.restrictTo ? (input.restrictTo.subscription ?? []) : undefined;
    if (subscriptionIds?.length !== 0) {
        const [row] = await input.tx
            .select({ n: sql<number>`count(*)::int` })
            .from(domainEvent)
            .where(scheduledChangeFilter({ subscriptionIds }));
        total += Number(row?.n ?? 0);
    }
    return total;
}
