import { sql } from 'drizzle-orm';
import { check, index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { aiUsage } from '../ai/ai_usage.dbschema.ts';
import { integrationSqlList } from '../integration/integration-sql-list.ts';
import { users } from '../user/user.dbschema.ts';
import { verticals } from '../vertical/vertical.dbschema.ts';
import { whatsappInboundMessages } from './whatsapp-inbound-message.dbschema.ts';

/** Kinds of WhatsApp quota term an interaction can be attributed to (HOS-2783 spec 6.5). */
export const WHATSAPP_QUOTA_TERM_KINDS = ['trial', 'monthly'] as const;

/** One value of {@link WHATSAPP_QUOTA_TERM_KINDS}. */
export type WhatsappQuotaTermKind = (typeof WHATSAPP_QUOTA_TERM_KINDS)[number];

/**
 * Which quota term each answered WhatsApp interaction consumed (HOS-2783 spec 6.6).
 *
 * One row per attributed interaction. The attribution rule is WhatsApp's, so it
 * lives here instead of on `ai_usage` (which `@repo/ai-core` writes for every AI
 * feature). `trial` rows are what a trial term counts; the monthly term counts
 * `ai_usage` MINUS the interactions attributed to a trial, so rows written before
 * this table existed count as monthly with no backfill.
 *
 * - `ai_usage_id` is unique: one attribution per metered interaction, and it
 *   disappears with its `ai_usage` row.
 * - `inbound_message_id` is unique: the recovery cron reprocessing the same
 *   message cannot attribute it twice. It is NULLABLE with `ON DELETE SET NULL`
 *   because `whatsapp-message-retention` hard-deletes inbound messages after 30
 *   days, while a trial attribution must outlive that (a trial can be extended).
 *   Postgres treats NULLs as distinct, so the unique constraint survives the purge.
 * - `window_start`/`window_end` record the term's window AT attribution time, for
 *   audit only; counting uses `created_at`, and an extension never rewrites them.
 *
 * Append-only: no soft delete and no `updated_at`.
 */
export const whatsappQuotaConsumptions = pgTable(
    'whatsapp_quota_consumption',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** The `ai_usage` row of the interaction. Unique. */
        aiUsageId: uuid('ai_usage_id')
            .notNull()
            .unique()
            .references(() => aiUsage.id, { onDelete: 'cascade' }),
        /** The inbound message answered. Unique while it exists (idempotency). */
        inboundMessageId: uuid('inbound_message_id')
            .unique()
            .references(() => whatsappInboundMessages.id, { onDelete: 'set null' }),
        termKind: varchar('term_kind', { length: 16 }).$type<WhatsappQuotaTermKind>().notNull(),
        /** The trial's vertical; `NULL` for a monthly attribution (CHECK). */
        vertical: varchar('vertical', { length: 32 }).references(() => verticals.id),
        windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
        windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
        /** The moment that counts. */
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_quota_consumption_user_term_created_idx: index(
            'whatsapp_quota_consumption_user_term_created_idx'
        ).on(table.userId, table.termKind, table.vertical, table.createdAt),
        whatsapp_quota_consumption_term_kind_check: check(
            'whatsapp_quota_consumption_term_kind_check',
            sql`${table.termKind} IN (${integrationSqlList({ values: WHATSAPP_QUOTA_TERM_KINDS })})`
        ),
        whatsapp_quota_consumption_vertical_check: check(
            'whatsapp_quota_consumption_vertical_check',
            sql`(${table.termKind} = 'trial') = (${table.vertical} IS NOT NULL)`
        )
    })
);

/** Select shape for `whatsapp_quota_consumption`. */
export type SelectWhatsappQuotaConsumption = typeof whatsappQuotaConsumptions.$inferSelect;
/** Insert shape for `whatsapp_quota_consumption`. */
export type InsertWhatsappQuotaConsumption = typeof whatsappQuotaConsumptions.$inferInsert;
