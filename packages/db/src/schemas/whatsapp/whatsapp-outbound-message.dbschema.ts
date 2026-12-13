import { sql } from 'drizzle-orm';
import { check, index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { integrationSqlList } from '../integration/integration-sql-list.ts';
import { users } from '../user/user.dbschema.ts';
import { whatsappInboundMessages } from './whatsapp-inbound-message.dbschema.ts';

/** Purpose of an outbound WhatsApp message (HOS-2185 spec 6.8). */
export const WHATSAPP_OUTBOUND_KINDS = [
    'reply',
    'confirmation',
    'link_confirmed',
    'unlinked_notice',
    'not_in_plan',
    'quota_warning_80',
    'quota_cut_off',
    'quota_limit_reply',
    'expired_action',
    'non_text',
    'apology',
    // HOS-2939: the link review flow (acknowledgement, approved, rejected).
    'link_review_ack',
    'link_review_resolved',
    'link_review_rejected'
] as const;

/** One value of {@link WHATSAPP_OUTBOUND_KINDS}. */
export type WhatsappOutboundKind = (typeof WHATSAPP_OUTBOUND_KINDS)[number];

/** Delivery states of an outbound message. */
export const WHATSAPP_OUTBOUND_STATUSES = [
    'queued',
    'sent',
    'delivered',
    'read',
    'failed'
] as const;

/** One value of {@link WHATSAPP_OUTBOUND_STATUSES}. */
export type WhatsappOutboundStatus = (typeof WHATSAPP_OUTBOUND_STATUSES)[number];

/**
 * Outbound WhatsApp messages (HOS-2185 T-011, spec 6.8 and 7).
 *
 * `wamid` is null until Meta accepts the send. `category` is always `service`
 * (replies inside the 24 h window). The (`user_id`, `kind`, `created_at`) index
 * serves the quota notices (quota warning, cut-off), deduplicated per
 * quota-term set through `quota_key` (HOS-2783).
 */
export const whatsappOutboundMessages = pgTable(
    'whatsapp_outbound_message',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Meta message id, set after a successful send. */
        wamid: varchar('wamid', { length: 255 }).unique(),
        userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
        toPhone: varchar('to_phone', { length: 32 }).notNull(),
        kind: varchar('kind', { length: 24 }).$type<WhatsappOutboundKind>().notNull(),
        category: varchar('category', { length: 16 }).notNull().default('service'),
        status: varchar('status', { length: 16 })
            .$type<WhatsappOutboundStatus>()
            .notNull()
            .default('queued'),
        /** The inbound message this one answers, when any. */
        inboundId: uuid('inbound_id').references(() => whatsappInboundMessages.id, {
            onDelete: 'set null'
        }),
        /**
         * HOS-2783 spec 6.7: identity of the quota-term set a quota notice
         * (`quota_warning_80`, `quota_cut_off`, and HOS-2921's
         * `quota_limit_reply`, which carries the key of its cut-off) was sent for, e.g.
         * `monthly@2026-12-01T03:00:00.000Z|trial:venue@2026-11-10T03:00:00.000Z`.
         * A notice repeats only for a NEW set, never inside the same one. `null`
         * for every other kind and for notices sent before the column existed.
         */
        quotaKey: varchar('quota_key', { length: 255 }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_outbound_message_user_kind_created_idx: index(
            'whatsapp_outbound_message_user_kind_created_idx'
        ).on(table.userId, table.kind, table.createdAt),
        whatsapp_outbound_message_inbound_idx: index('whatsapp_outbound_message_inbound_idx').on(
            table.inboundId
        ),
        whatsapp_outbound_message_kind_check: check(
            'whatsapp_outbound_message_kind_check',
            sql`${table.kind} IN (${integrationSqlList({ values: WHATSAPP_OUTBOUND_KINDS })})`
        ),
        whatsapp_outbound_message_status_check: check(
            'whatsapp_outbound_message_status_check',
            sql`${table.status} IN (${integrationSqlList({ values: WHATSAPP_OUTBOUND_STATUSES })})`
        ),
        whatsapp_outbound_message_category_check: check(
            'whatsapp_outbound_message_category_check',
            sql`${table.category} = 'service'`
        )
    })
);

/** Insert shape of a `whatsapp_outbound_message` row. */
export type InsertWhatsappOutboundMessage = typeof whatsappOutboundMessages.$inferInsert;
/** Select shape of a `whatsapp_outbound_message` row. */
export type SelectWhatsappOutboundMessage = typeof whatsappOutboundMessages.$inferSelect;
