import { sql } from 'drizzle-orm';
import {
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { integrationSqlList } from '../integration/integration-sql-list.ts';
import { users } from '../user/user.dbschema.ts';

/**
 * Kinds of inbound WhatsApp message the assistant distinguishes (HOS-2185 spec
 * 6.3). `audio` (HOS-2923) is a voice note, transcribed before the agent runs.
 */
export const WHATSAPP_INBOUND_TYPES = ['text', 'interactive', 'audio', 'other'] as const;

/** One value of {@link WHATSAPP_INBOUND_TYPES}. */
export type WhatsappInboundType = (typeof WHATSAPP_INBOUND_TYPES)[number];

/** Processing states of an inbound message (HOS-2185 spec 6.3). */
export const WHATSAPP_INBOUND_STATUSES = [
    'pending',
    'processing',
    'done',
    'failed',
    'ignored'
] as const;

/** One value of {@link WHATSAPP_INBOUND_STATUSES}. */
export type WhatsappInboundStatus = (typeof WHATSAPP_INBOUND_STATUSES)[number];

/**
 * Inbound WhatsApp messages (HOS-2185 T-011, spec 6.3 and 7).
 *
 * `wamid` is Meta's message id and the idempotency key: a redelivered webhook
 * hits the unique constraint instead of being processed twice. `status` and
 * `lease_until` drive the `whatsapp-inbound-recovery` cron (fire-and-forget
 * processing, OQ-6). `received_at` is Meta's own timestamp and anchors the 24 h
 * customer-service window.
 */
export const whatsappInboundMessages = pgTable(
    'whatsapp_inbound_message',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Meta message id. Unique: the idempotency key. */
        wamid: varchar('wamid', { length: 255 }).notNull().unique(),
        /** Sender phone in canonical E.164 (ingest normalizes Meta's `from`; falls back to `+<digits>` when unreadable). */
        fromPhone: varchar('from_phone', { length: 32 }).notNull(),
        /** Resolved user, null while the phone is not linked. */
        userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
        type: varchar('type', { length: 16 }).$type<WhatsappInboundType>().notNull(),
        body: text('body'),
        /** Payload of an interactive button reply. */
        buttonPayload: varchar('button_payload', { length: 255 }),
        /**
         * Meta media id of an `audio` row (HOS-2923), resolved to a short-lived
         * download URL when the row is processed. The audio itself is never stored.
         */
        mediaId: varchar('media_id', { length: 255 }),
        /**
         * When this `audio` row took one of its user's daily transcription
         * slots (HOS-2923), set under the per-user quota lock right before the
         * speech-to-text call. Counting these rows, not `ai_usage`, bounds the
         * daily cap even under concurrent notes or a failed metering write.
         */
        transcriptionReservedAt: timestamp('transcription_reserved_at', { withTimezone: true }),
        status: varchar('status', { length: 16 })
            .$type<WhatsappInboundStatus>()
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        leaseUntil: timestamp('lease_until', { withTimezone: true }),
        receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_inbound_message_status_lease_idx: index(
            'whatsapp_inbound_message_status_lease_idx'
        ).on(table.status, table.leaseUntil),
        whatsapp_inbound_message_created_at_idx: index(
            'whatsapp_inbound_message_created_at_idx'
        ).on(table.createdAt),
        whatsapp_inbound_message_user_idx: index('whatsapp_inbound_message_user_idx').on(
            table.userId
        ),
        /** HOS-2939: the latest inbound of a number anchors the 24 h window of a late notice. */
        whatsapp_inbound_message_from_phone_received_idx: index(
            'whatsapp_inbound_message_from_phone_received_idx'
        ).on(table.fromPhone, table.receivedAt),
        whatsapp_inbound_message_status_check: check(
            'whatsapp_inbound_message_status_check',
            sql`${table.status} IN (${integrationSqlList({ values: WHATSAPP_INBOUND_STATUSES })})`
        ),
        whatsapp_inbound_message_type_check: check(
            'whatsapp_inbound_message_type_check',
            sql`${table.type} IN (${integrationSqlList({ values: WHATSAPP_INBOUND_TYPES })})`
        ),
        whatsapp_inbound_message_attempts_check: check(
            'whatsapp_inbound_message_attempts_check',
            sql`${table.attempts} >= 0`
        )
    })
);

/** Insert shape of a `whatsapp_inbound_message` row. */
export type InsertWhatsappInboundMessage = typeof whatsappInboundMessages.$inferInsert;
/** Select shape of a `whatsapp_inbound_message` row. */
export type SelectWhatsappInboundMessage = typeof whatsappInboundMessages.$inferSelect;
