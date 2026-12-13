import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { integrationSqlList } from '../integration/integration-sql-list.ts';
import { users } from '../user/user.dbschema.ts';

/**
 * Who revoked a link (HOS-2939 spec 6.4): its own user from the panel, or an
 * admin resolving a link review request. Rows revoked before the column
 * existed keep `NULL` (nobody knows who revoked them).
 */
export const WHATSAPP_LINK_REVOKED_KINDS = ['USER', 'ADMIN'] as const;

/** One value of {@link WHATSAPP_LINK_REVOKED_KINDS}. */
export type WhatsappLinkRevokedKind = (typeof WHATSAPP_LINK_REVOKED_KINDS)[number];

/**
 * Link between a user and a WhatsApp phone (HOS-2185 T-012, spec 6.4, AC-5).
 *
 * "One active link per user and per phone" with history kept on unlink: both
 * unique indexes are PARTIAL (`revoked_at IS NULL`). A plain unique on `user_id`
 * would make re-linking after an unlink impossible. Unlinking sets `revoked_at`
 * and never deletes the row; `revoked_by`, `revoked_reason` and `revoked_kind`
 * record who revoked it and why (HOS-2939).
 */
export const whatsappLinks = pgTable(
    'whatsapp_link',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** Linked phone in E.164 format. */
        phoneE164: varchar('phone_e164', { length: 20 }).notNull(),
        linkedAt: timestamp('linked_at', { withTimezone: true }).defaultNow().notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        /** The user (owner or admin) who revoked the link. */
        revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' }),
        /** The admin's reason, for an ADMIN revocation. */
        revokedReason: text('revoked_reason'),
        revokedKind: varchar('revoked_kind', { length: 8 }).$type<WhatsappLinkRevokedKind>()
    },
    (table) => ({
        whatsapp_link_active_user_unique: uniqueIndex('whatsapp_link_active_user_unique')
            .on(table.userId)
            .where(sql`${table.revokedAt} IS NULL`),
        whatsapp_link_active_phone_unique: uniqueIndex('whatsapp_link_active_phone_unique')
            .on(table.phoneE164)
            .where(sql`${table.revokedAt} IS NULL`),
        whatsapp_link_revoked_kind_check: check(
            'whatsapp_link_revoked_kind_check',
            sql`${table.revokedKind} IS NULL OR ${table.revokedKind} IN (${integrationSqlList({ values: WHATSAPP_LINK_REVOKED_KINDS })})`
        )
    })
);

/** Insert shape of a `whatsapp_link` row. */
export type InsertWhatsappLink = typeof whatsappLinks.$inferInsert;
/** Select shape of a `whatsapp_link` row. */
export type SelectWhatsappLink = typeof whatsappLinks.$inferSelect;
