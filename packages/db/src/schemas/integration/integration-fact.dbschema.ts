import { sql } from 'drizzle-orm';
import {
    bigint,
    check,
    customType,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    varchar
} from 'drizzle-orm/pg-core';

/**
 * PostgreSQL `xid8`: a 64-bit, never-wrapping transaction id. Read and written as
 * its decimal text form; compare it in SQL, never in JavaScript.
 */
const xid8 = customType<{ data: string; driverData: string }>({
    dataType() {
        return 'xid8';
    }
});

/** Row operations the capture trigger records. DELETE is never captured. */
export const INTEGRATION_FACT_OPS = ['INSERT', 'UPDATE'] as const;

/** Longest `integration_fact.failure_reason` the column holds. */
export const INTEGRATION_FACT_FAILURE_REASON_MAX_LENGTH = 200;

/** One operation of {@link INTEGRATION_FACT_OPS}. */
export type IntegrationFactOp = (typeof INTEGRATION_FACT_OPS)[number];

/**
 * Raw row changes captured for the outbound integrations relay (HOS-2780 D-1, D-2;
 * spec sections 7.2, 7.3, 8.1).
 *
 * INSERTED ONLY BY THE DATABASE. The generic `integration_capture()` trigger
 * (`extras/061-hos2780-integration-capture.trigger.sql`) inserts one row per watched
 * change of a captured table, in the same transaction as the change: a rollback
 * leaves no fact. No TypeScript code inserts into this table
 * (`scripts/check-integration-outbox-writers.ts`, AC-20). The relay's translate step
 * deletes the facts it translated and marks the ones whose translator threw
 * (`failed_at`); `IntegrationFactModel.requeueFailedFacts` clears that mark. Only
 * the tables with a registered translator carry the trigger (D-10), so a fact never
 * waits for a missing translator.
 *
 * - `txid` is the producing transaction (`pg_current_xact_id()`). The relay reads only
 *   facts with `txid < pg_snapshot_xmin(pg_current_snapshot())`, ordered by
 *   `(txid, id)` (transaction start order, not commit order): a visible fact below
 *   the snapshot's xmin is committed, and a fact that becomes visible later has a
 *   txid at or above that xmin, so it is never read after a fact with a larger txid
 *   has already been served.
 * - `old` / `new` hold only the table's declared key and watched columns
 *   (`INTEGRATION_CAPTURED_TABLES`), never the whole row.
 * - Rows live at most one relay cycle while the relay runs (section 7.12).
 */
export const integrationFacts = pgTable(
    'integration_fact',
    {
        id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
        /** Producing transaction. */
        txid: xid8('txid').notNull().default(sql`pg_current_xact_id()`),
        /** Captured table (`TG_TABLE_NAME`). */
        tableName: varchar('table_name', { length: 63 }).notNull(),
        /** `INSERT` or `UPDATE`. */
        op: varchar('op', { length: 6 }).$type<IntegrationFactOp>().notNull(),
        /** The captured row's `id`, as text. */
        rowId: text('row_id').notNull(),
        /** Key and watched columns before the change; null on INSERT. */
        old: jsonb('old').$type<Readonly<Record<string, unknown>>>(),
        /** Key and watched columns after the change. */
        new: jsonb('new').$type<Readonly<Record<string, unknown>>>().notNull(),
        /** When the trigger captured it. */
        capturedAt: timestamp('captured_at', { withTimezone: true }).defaultNow().notNull(),
        /**
         * Set when the fact's translator threw. A failed fact is kept, never re-read by
         * the relay, and becomes readable again only through
         * `IntegrationFactModel.requeueFailedFacts`.
         */
        failedAt: timestamp('failed_at', { withTimezone: true }),
        /** Why it failed: an error name or code, never row values. */
        failureReason: varchar('failure_reason', {
            length: INTEGRATION_FACT_FAILURE_REASON_MAX_LENGTH
        })
    },
    (table) => ({
        integration_fact_txid_id_idx: index('integration_fact_txid_id_idx')
            .on(table.txid, table.id)
            .where(sql`${table.failedAt} IS NULL`),
        integration_fact_failure_pair_check: check(
            'integration_fact_failure_pair_check',
            sql`(${table.failedAt} IS NULL) = (${table.failureReason} IS NULL)`
        ),
        integration_fact_op_check: check(
            'integration_fact_op_check',
            sql`${table.op} IN ('INSERT', 'UPDATE')`
        )
    })
);

/** Select shape of an `integration_fact` row. */
export type SelectIntegrationFact = typeof integrationFacts.$inferSelect;
