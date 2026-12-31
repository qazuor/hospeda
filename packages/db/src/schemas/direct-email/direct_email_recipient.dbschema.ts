import { relations, sql } from 'drizzle-orm';
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { DirectEmailRecipientStatusPgEnum } from '../enums.dbschema.ts';
import { directEmailMessages } from './direct_email_message.dbschema.ts';

/**
 * Direct email recipients table (HOS-2685).
 *
 * One row per address of a message. Created by the send with `sent`, `failed`
 * or `suppressed`; the Brevo webhook then moves `sent` rows to `delivered`,
 * `opened` or `bounced`, matched by `provider_message_id`.
 */
export const directEmailRecipients = pgTable(
    'direct_email_recipient',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        /** FK → direct_email_message.id. Dropping a message drops its recipients. */
        messageId: uuid('message_id')
            .notNull()
            .references(() => directEmailMessages.id, { onDelete: 'cascade' }),

        /** Recipient address, lowercased. */
        email: varchar('email', { length: 254 }).notNull(),

        /**
         * Opaque opt-out token of this recipient's footer link: 32 random bytes,
         * base64url. It carries no address; the opt-out looks the row up by it.
         */
        optOutToken: varchar('opt_out_token', { length: 64 }).notNull(),

        status: DirectEmailRecipientStatusPgEnum('status').notNull(),
        userId: uuid('user_id'),
        failureKind: varchar('failure_kind', { length: 20, enum: ['rejected', 'uncertain'] }),

        /** Brevo message id returned by the send. Webhook events match on it. */
        providerMessageId: varchar('provider_message_id', { length: 255 }),

        /** Provider error on `failed`. */
        errorMessage: text('error_message'),

        sentAt: timestamp('sent_at', { withTimezone: true }),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        openedAt: timestamp('opened_at', { withTimezone: true }),
        bouncedAt: timestamp('bounced_at', { withTimezone: true })
    },
    (table) => ({
        messageEmail: uniqueIndex('direct_email_recipient_message_email_uidx').on(
            table.messageId,
            table.email
        ),
        failureKindCheck: check(
            'direct_email_recipient_failure_kind_ck',
            sql`${table.failureKind} IN ('rejected', 'uncertain')`
        ),
        /** Detail page: recipients of one message. */
        direct_email_recipient_message_idx: index('direct_email_recipient_message_idx').on(
            table.messageId
        ),

        /** Brevo webhook lookup by message id. */
        direct_email_recipient_provider_message_id_idx: index(
            'direct_email_recipient_provider_message_id_idx'
        ).on(table.providerMessageId),

        /** Opt-out lookup by token; unique so a token identifies exactly one recipient. */
        direct_email_recipient_opt_out_token_uidx: uniqueIndex(
            'direct_email_recipient_opt_out_token_uidx'
        ).on(table.optOutToken)
    })
);

/** Append-only history of attempts, including attempts whose outcome is still unknown. */
export const directEmailGroupAttempts = pgTable(
    'direct_email_group_attempt',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        messageId: uuid('message_id')
            .notNull()
            .references(() => directEmailMessages.id, { onDelete: 'cascade' }),
        recipientId: uuid('recipient_id')
            .notNull()
            .references(() => directEmailRecipients.id, { onDelete: 'cascade' }),
        attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull(),
        outcome: varchar('outcome', {
            length: 20,
            enum: ['accepted', 'rejected', 'uncertain', 'rate_limited', 'skipped']
        })
    },
    (table) => [
        index('direct_email_group_attempt_at_idx').on(table.attemptedAt),
        index('direct_email_group_attempt_message_at_idx').on(table.messageId, table.attemptedAt),
        check(
            'direct_email_group_attempt_outcome_ck',
            sql`${table.outcome} IN ('accepted', 'rejected', 'uncertain', 'rate_limited', 'skipped')`
        )
    ]
);

/** Drizzle relations for `direct_email_recipient`. */
export const directEmailRecipientsRelations = relations(directEmailRecipients, ({ one }) => ({
    message: one(directEmailMessages, {
        fields: [directEmailRecipients.messageId],
        references: [directEmailMessages.id]
    })
}));

/** Type inference helpers. */
export type InsertDirectEmailRecipient = typeof directEmailRecipients.$inferInsert;
export type SelectDirectEmailRecipient = typeof directEmailRecipients.$inferSelect;
