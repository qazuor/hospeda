import { sql } from 'drizzle-orm';
import { check, index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';

/**
 * What the provider can report about one mail (HOS-3774). Varchar plus CHECK, not a
 * pg enum, for the same reason as `EMAIL_OUTBOX_STATUSES`: a closed set local to this
 * table.
 */
export const MAIL_DELIVERY_EVENTS = [
    'delivered',
    'deferred',
    'soft_bounce',
    'hard_bounce',
    'blocked',
    'invalid_email',
    'spam',
    'error'
] as const;

/** One kind of delivery notice. */
export type MailDeliveryEventKind = (typeof MAIL_DELIVERY_EVENTS)[number];

/**
 * Our own codes for why a mail was not delivered. The provider's free text can carry
 * links or addresses, so it is turned into one of these BEFORE it is stored.
 */
export const MAIL_DELIVERY_REASONS = [
    'mailbox_full',
    'mailbox_not_found',
    'rejected_as_spam',
    'domain_problem',
    'temporary',
    'unknown'
] as const;

/** One delivery-failure reason code. */
export type MailDeliveryReason = (typeof MAIL_DELIVERY_REASONS)[number];

/** Renders a closed set as the value list of an `IN (...)` CHECK. */
const inList = (values: readonly string[]) =>
    sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Delivery notices of outgoing mail (HOS-3774): one row per notice.
 *
 * Its own table, not columns on `email_outbox` / `notification_log`, because a notice
 * can arrive before the send row is committed and one mail can get several of them
 * (`deferred`, then `delivered`). It is joined to a send by provider message id and
 * recipient, with no foreign key.
 *
 * Never stores the mail's subject, body or links, nor the provider's own text.
 */
export const mailDeliveryEvents = pgTable(
    'mail_delivery_event',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        /** Provider that sent the notice, e.g. `brevo`. */
        provider: varchar('provider', { length: 20 }).notNull(),

        /** Message id the provider returned when it accepted the mail. */
        providerMessageId: varchar('provider_message_id', { length: 512 }).notNull(),

        /** Address the notice is about, in lower case. */
        recipient: varchar('recipient', { length: 255 }).notNull(),

        /** What happened. See {@link MAIL_DELIVERY_EVENTS}. */
        event: varchar('event', { length: 20 }).$type<MailDeliveryEventKind>().notNull(),

        /** Our code for the reason, when there is one. See {@link MAIL_DELIVERY_REASONS}. */
        reasonCode: varchar('reason_code', { length: 30 }).$type<MailDeliveryReason>(),

        /** When it happened, according to the provider. */
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),

        /** When we received the notice. */
        receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        /** Drops a redelivered notice and keeps two `deferred` of different instants. */
        mail_delivery_event_notice_uidx: uniqueIndex('mail_delivery_event_notice_uidx').on(
            table.provider,
            table.providerMessageId,
            table.recipient,
            table.event,
            table.occurredAt
        ),

        /** Joins the notices of a send, whatever the provider. */
        mail_delivery_event_message_idx: index('mail_delivery_event_message_idx').on(
            table.providerMessageId
        ),

        /** Retention purge and "last notice received". */
        mail_delivery_event_received_at_idx: index('mail_delivery_event_received_at_idx').on(
            table.receivedAt
        ),

        mail_delivery_event_event_check: check(
            'mail_delivery_event_event_check',
            sql`${table.event} IN (${inList(MAIL_DELIVERY_EVENTS)})`
        ),

        mail_delivery_event_reason_code_check: check(
            'mail_delivery_event_reason_code_check',
            sql`${table.reasonCode} IN (${inList(MAIL_DELIVERY_REASONS)})`
        )
    })
);

/** Insert shape of a `mail_delivery_event` row. */
export type InsertMailDeliveryEvent = typeof mailDeliveryEvents.$inferInsert;
/** Select shape of a `mail_delivery_event` row. */
export type SelectMailDeliveryEvent = typeof mailDeliveryEvents.$inferSelect;
