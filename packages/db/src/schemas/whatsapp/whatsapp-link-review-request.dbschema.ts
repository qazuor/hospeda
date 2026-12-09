import { sql } from 'drizzle-orm';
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
import { integrationSqlList } from '../integration/integration-sql-list.ts';
import { users } from '../user/user.dbschema.ts';
import { whatsappLinks } from './whatsapp-link.dbschema.ts';

/**
 * States of a link review request (HOS-2939 spec 6.3).
 *
 * - `PENDING`: waiting for an admin.
 * - `REVOKED`: an admin revoked the old link; the number is free to link again.
 * - `REJECTED`: an admin turned the request down.
 * - `SUPERSEDED`: the old link was revoked by another path (its owner unlinked
 *   it from the panel) before an admin acted. No action is needed.
 */
export const WHATSAPP_LINK_REVIEW_STATUSES = [
    'PENDING',
    'REVOKED',
    'REJECTED',
    'SUPERSEDED'
] as const;

/** One value of {@link WHATSAPP_LINK_REVIEW_STATUSES}. */
export type WhatsappLinkReviewStatus = (typeof WHATSAPP_LINK_REVIEW_STATUSES)[number];

/**
 * A request, sent from the WhatsApp bot, to free a number that is linked to
 * another account (HOS-2939 spec 6.3).
 *
 * The row is the audit record of the request: once resolved it is never edited
 * again, except for `requester_notified_at`, which records when the bot told
 * the requester about the outcome. A partial unique index keeps ONE open
 * request per number. `requested_inbound_id` has no foreign key on purpose:
 * inbound rows are purged by the retention job, the request outlives them.
 */
export const whatsappLinkReviewRequests = pgTable(
    'whatsapp_link_review_request',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The number that asks to be freed, canonical E.164. */
        phoneE164: varchar('phone_e164', { length: 20 }).notNull(),
        status: varchar('status', { length: 16 })
            .$type<WhatsappLinkReviewStatus>()
            .notNull()
            .default('PENDING'),
        requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
        /** The inbound button tap that created the request (no FK, see table doc). */
        requestedInboundId: uuid('requested_inbound_id'),
        /**
         * The account whose (unconsumed) link code the requester had sent, when
         * it was still pending at tap time (spec D-6). Never shown to the bot.
         */
        requesterUserId: uuid('requester_user_id').references(() => users.id, {
            onDelete: 'set null'
        }),
        /** The active link of the number when the request was created. */
        targetLinkId: uuid('target_link_id').references(() => whatsappLinks.id, {
            onDelete: 'set null'
        }),
        resolvedAt: timestamp('resolved_at', { withTimezone: true }),
        resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
        /** Internal reason of the resolution. Never sent to the requester. */
        resolutionReason: text('resolution_reason'),
        /** When the bot told the requester about the outcome (spec D-5). */
        requesterNotifiedAt: timestamp('requester_notified_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_link_review_pending_phone_unique: uniqueIndex(
            'whatsapp_link_review_pending_phone_unique'
        )
            .on(table.phoneE164)
            .where(sql`${table.status} = 'PENDING'`),
        whatsapp_link_review_phone_requested_idx: index(
            'whatsapp_link_review_phone_requested_idx'
        ).on(table.phoneE164, table.requestedAt),
        whatsapp_link_review_status_requested_idx: index(
            'whatsapp_link_review_status_requested_idx'
        ).on(table.status, table.requestedAt),
        whatsapp_link_review_status_check: check(
            'whatsapp_link_review_status_check',
            sql`${table.status} IN (${integrationSqlList({ values: WHATSAPP_LINK_REVIEW_STATUSES })})`
        ),
        whatsapp_link_review_resolution_check: check(
            'whatsapp_link_review_resolution_check',
            sql`${table.status} NOT IN ('REVOKED', 'REJECTED') OR (${table.resolvedAt} IS NOT NULL AND ${table.resolutionReason} IS NOT NULL AND length(btrim(${table.resolutionReason})) > 0)`
        )
    })
);

/** Insert shape of a `whatsapp_link_review_request` row. */
export type InsertWhatsappLinkReviewRequest = typeof whatsappLinkReviewRequests.$inferInsert;
/** Select shape of a `whatsapp_link_review_request` row. */
export type SelectWhatsappLinkReviewRequest = typeof whatsappLinkReviewRequests.$inferSelect;
