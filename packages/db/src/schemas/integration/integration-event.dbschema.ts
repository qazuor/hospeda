import { INTEGRATION_EVENT_TYPES, type IntegrationEventType } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import {
    bigint,
    boolean,
    check,
    index,
    jsonb,
    pgSequence,
    pgTable,
    smallint,
    text,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { integrationSqlList } from './integration-sql-list.ts';

/**
 * The sequence that numbers integration events (HOS-2780 D-1). `nextval` is called
 * only by the relay's insert helper, under the relay advisory lock held until
 * commit: the writers are serialised, so no `seq` below one already committed is
 * filled in later. Within a run `seq` follows the facts' `(txid, id)` order, which
 * is transaction start order, not commit order.
 */
export const integrationEventSeq = pgSequence('integration_event_seq', {
    startWith: 1,
    increment: 1,
    minValue: 1,
    cache: 1
});

/**
 * Translated business events for integration clients (HOS-2780 spec 8.1).
 *
 * APPEND-ONLY. A `BEFORE UPDATE OR DELETE` trigger
 * (`extras/062-hos2780-integration-event-append-only.trigger.sql`) rejects both
 * unless the session sets `app.integration_retention = 'on'` (retention job) or
 * `app.integration_pseudonymise = 'on'` (account closure). `TRUNCATE` is not a row
 * operation and stays available to test setup.
 *
 * Only `insertIntegrationEvents` (`@repo/service-core`, `services/integration/`)
 * inserts here (AC-20, `scripts/check-integration-outbox-writers.ts`).
 *
 * - `seq` has no default on purpose: a row without an explicit
 *   `nextval('integration_event_seq')` cannot be inserted.
 * - `natural_key` is the idempotency key shared by live translation and backfill.
 * - `quarantined_at` marks an invalid or oversized payload: stored, never delivered;
 *   `quarantine_reason` says why, without values.
 * - `created_at` becomes the envelope's `emittedAt`.
 */
export const integrationEvents = pgTable(
    'integration_event',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        seq: bigint('seq', { mode: 'number' }).notNull().unique('integration_event_seq_unique'),
        type: varchar('type', { length: 64 }).$type<IntegrationEventType>().notNull(),
        version: smallint('version').notNull().default(1),
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        subjectUserId: uuid('subject_user_id'),
        subjectVertical: varchar('subject_vertical', { length: 16 }),
        naturalKey: text('natural_key').notNull().unique('integration_event_natural_key_unique'),
        data: jsonb('data').$type<Readonly<Record<string, unknown>>>().notNull(),
        historical: boolean('historical').notNull().default(false),
        quarantinedAt: timestamp('quarantined_at', { withTimezone: true }),
        /**
         * Why the event was quarantined: the Zod issue paths and codes
         * (`data.email:invalid_format`), or `oversized`. Never values.
         */
        quarantineReason: text('quarantine_reason'),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        integration_event_type_seq_idx: index('integration_event_type_seq_idx').on(
            table.type,
            table.seq
        ),
        integration_event_subject_user_idx: index('integration_event_subject_user_idx').on(
            table.subjectUserId
        ),
        integration_event_type_check: check(
            'integration_event_type_check',
            sql`${table.type} IN (${integrationSqlList({ values: INTEGRATION_EVENT_TYPES })})`
        ),
        integration_event_data_object_check: check(
            'integration_event_data_object_check',
            sql`jsonb_typeof(${table.data}) = 'object'`
        ),
        integration_event_quarantine_pair_check: check(
            'integration_event_quarantine_pair_check',
            sql`(${table.quarantinedAt} IS NULL) = (${table.quarantineReason} IS NULL)`
        )
    })
);

/** Insert shape of an `integration_event` row. */
export type InsertIntegrationEvent = typeof integrationEvents.$inferInsert;
/** Select shape of an `integration_event` row. */
export type SelectIntegrationEvent = typeof integrationEvents.$inferSelect;
