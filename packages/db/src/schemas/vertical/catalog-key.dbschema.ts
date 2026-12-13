import {
    AGGREGATION_STRATEGIES,
    COUNTING_WINDOWS,
    ENFORCEMENT_STRATEGIES,
    KEY_CLASSES,
    KEY_KINDS,
    KEY_SCOPES
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { check, pgTable, varchar } from 'drizzle-orm/pg-core';
import { quotedList } from './quoted-list.ts';

/**
 * `catalog_key` — the table of entitlement and limit keys (HOS-1430).
 *
 * One row per key declared in the code catalog (`CATALOG_KEY_DEFINITIONS` in
 * `@repo/schemas`), written by the structural migration. Plan assignments will
 * reference `key` by foreign key, so the database rejects a key the code does
 * not know. Names and the declared attributes only: no values, prices or
 * assignments. Lean reference table: no audit columns, never edited at runtime.
 */
export const catalogKeys = pgTable(
    'catalog_key',
    {
        /** The key name, e.g. `max_photos_per_accommodation`. Primary key. */
        key: varchar('key', { length: 64 }).primaryKey(),
        /** `entitlement` (boolean) or `limit` (numeric). */
        kind: varchar('kind', { length: 16 }).notNull(),
        /** `vertical` (resolved per user + vertical) or `global` (per user). */
        scope: varchar('scope', { length: 16 }).notNull(),
        /** How several sources of the key fold into one value. */
        aggregationStrategy: varchar('aggregation_strategy', { length: 16 }).notNull(),
        /** What happens to the excess when the effective value drops. */
        enforcementStrategy: varchar('enforcement_strategy', { length: 16 }).notNull(),
        /** `COMMERCIAL` or `BASE` (spec `COMERCIAL` / `DE_ACCESO`); the attribute the `G-R3` validation reads. */
        keyClass: varchar('key_class', { length: 16 }).notNull(),
        /**
         * Counting window of a limit key (HOS-2783): `calendar_month` or
         * `trial_period`. Required for limits, `NULL` for entitlements (CHECK).
         */
        countingWindow: varchar('counting_window', { length: 16 })
    },
    (t) => ({
        kindCheck: check('ck_catalog_key_kind', sql`${t.kind} IN (${quotedList(KEY_KINDS)})`),
        scopeCheck: check('ck_catalog_key_scope', sql`${t.scope} IN (${quotedList(KEY_SCOPES)})`),
        aggregationCheck: check(
            'ck_catalog_key_aggregation_strategy',
            sql`${t.aggregationStrategy} IN (${quotedList(AGGREGATION_STRATEGIES)})`
        ),
        enforcementCheck: check(
            'ck_catalog_key_enforcement_strategy',
            sql`${t.enforcementStrategy} IN (${quotedList(ENFORCEMENT_STRATEGIES)})`
        ),
        classCheck: check(
            'ck_catalog_key_class',
            sql`${t.keyClass} IN (${quotedList(KEY_CLASSES)})`
        ),
        // `IS NOT NULL` is load-bearing: without it a limit row with a NULL window
        // makes the first disjunct NULL (not FALSE), the whole OR NULL, and a CHECK
        // that evaluates to NULL PASSES (three-valued logic).
        countingWindowCheck: check(
            'ck_catalog_key_counting_window',
            sql`(${t.kind} = 'limit' AND ${t.countingWindow} IS NOT NULL AND ${t.countingWindow} IN (${quotedList(COUNTING_WINDOWS)})) OR (${t.kind} = 'entitlement' AND ${t.countingWindow} IS NULL)`
        )
    })
);

/** Insert shape for `catalog_key`. */
export type InsertCatalogKey = typeof catalogKeys.$inferInsert;
/** Select shape for `catalog_key`. */
export type SelectCatalogKey = typeof catalogKeys.$inferSelect;
