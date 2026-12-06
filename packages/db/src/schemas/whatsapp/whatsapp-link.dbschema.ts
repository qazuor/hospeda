import { sql } from 'drizzle-orm';
import { pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';

/**
 * Link between a user and a WhatsApp phone (HOS-2185 T-012, spec 6.4, AC-5).
 *
 * "One active link per user and per phone" with history kept on unlink: both
 * unique indexes are PARTIAL (`revoked_at IS NULL`). A plain unique on `user_id`
 * would make re-linking after an unlink impossible. Unlinking sets `revoked_at`
 * and never deletes the row.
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
        revokedAt: timestamp('revoked_at', { withTimezone: true })
    },
    (table) => ({
        whatsapp_link_active_user_unique: uniqueIndex('whatsapp_link_active_user_unique')
            .on(table.userId)
            .where(sql`${table.revokedAt} IS NULL`),
        whatsapp_link_active_phone_unique: uniqueIndex('whatsapp_link_active_phone_unique')
            .on(table.phoneE164)
            .where(sql`${table.revokedAt} IS NULL`)
    })
);

/** Insert shape of a `whatsapp_link` row. */
export type InsertWhatsappLink = typeof whatsappLinks.$inferInsert;
/** Select shape of a `whatsapp_link` row. */
export type SelectWhatsappLink = typeof whatsappLinks.$inferSelect;
