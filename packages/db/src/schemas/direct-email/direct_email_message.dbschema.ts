import { relations, sql } from 'drizzle-orm';
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { commercialProposalVersions } from '../commercial-proposal/commercial-proposal.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { directEmailTemplates } from './direct_email_template.dbschema.ts';

/**
 * Direct email messages table (HOS-2685).
 *
 * One row per real send of a one-to-one email composed in the admin panel.
 * `body_json` is the TipTap document as sent: later edits to the template it
 * started from never change it. Test sends create no row.
 */
export const directEmailMessages = pgTable(
    'direct_email_message',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        /** Email subject, as sent. */
        subject: varchar('subject', { length: 200 }).notNull(),

        /** TipTap document JSON, as sent. */
        bodyJson: jsonb('body_json').notNull(),

        /** Template the admin started from. NULL when none, or when it was hard-deleted. */
        templateId: uuid('template_id').references(() => directEmailTemplates.id, {
            onDelete: 'set null'
        }),

        /** FK → users.id. Admin who sent the message. */
        sentBy: uuid('sent_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),

        /** From address used for this send. */
        fromEmail: text('from_email').notNull(),

        /** Reply-To address: the sending admin's own email. */
        replyToEmail: text('reply_to_email').notNull(),

        /**
         * Client-generated UUID of the compose session. A repeated send with the same key
         * (an admin retrying after a timeout) never sends again: it replays this message.
         */
        idempotencyKey: uuid('idempotency_key').notNull(),

        /**
         * Proposal version this email sent (HOS-3250). Written in the same insert as
         * the message, so a proposal email never shows in the direct email history.
         */
        commercialProposalVersionId: uuid('commercial_proposal_version_id').references(
            () => commercialProposalVersions.id,
            { onDelete: 'restrict' }
        ),
        segmentKey: varchar('segment_key', { length: 60 }),
        groupStatus: varchar('group_status', {
            length: 20,
            enum: ['queued', 'sending', 'done', 'stopped']
        }),
        stopReason: varchar('stop_reason', { length: 40 }),
        audienceTotal: integer('audience_total'),
        fromName: varchar('from_name', { length: 120 }),
        lockedBy: varchar('locked_by', { length: 100 }),
        lockedUntil: timestamp('locked_until', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),

        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        groupFields: check(
            'direct_email_message_group_fields_ck',
            sql`(${table.segmentKey} IS NULL) = (${table.groupStatus} IS NULL) AND ${table.groupStatus} IN ('queued', 'sending', 'done', 'stopped')`
        ),
        activeGroup: uniqueIndex('direct_email_message_active_group_uidx')
            .on(sql`(1)`)
            .where(sql`${table.groupStatus} IN ('queued', 'sending')`),
        /** History list: newest first. */
        direct_email_message_created_at_idx: index('direct_email_message_created_at_idx').on(
            table.createdAt
        ),

        /** Audit: messages by sender. */
        direct_email_message_sent_by_idx: index('direct_email_message_sent_by_idx').on(
            table.sentBy
        ),

        /** Sends of one proposal version, and the filter of the direct email history. */
        direct_email_message_proposal_version_idx: index(
            'direct_email_message_proposal_version_idx'
        ).on(table.commercialProposalVersionId),

        /** One message per compose session (idempotent send). */
        direct_email_message_idempotency_key_uidx: uniqueIndex(
            'direct_email_message_idempotency_key_uidx'
        ).on(table.idempotencyKey)
    })
);

/** Drizzle relations for `direct_email_message`. */
export const directEmailMessagesRelations = relations(directEmailMessages, ({ one }) => ({
    sender: one(users, {
        fields: [directEmailMessages.sentBy],
        references: [users.id]
    }),
    template: one(directEmailTemplates, {
        fields: [directEmailMessages.templateId],
        references: [directEmailTemplates.id]
    })
}));

/** Type inference helpers. */
export type InsertDirectEmailMessage = typeof directEmailMessages.$inferInsert;
export type SelectDirectEmailMessage = typeof directEmailMessages.$inferSelect;
