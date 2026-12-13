import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';

/**
 * Single-use WhatsApp linking codes (HOS-2185 T-012, spec 6.4).
 *
 * Only the sha256 hash of the code is stored, never the code. Codes expire after
 * 15 minutes. Consumption is an atomic conditional update on `used_at IS NULL`.
 */
export const whatsappLinkCodes = pgTable(
    'whatsapp_link_code',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** sha256 hex digest of the code. */
        codeHash: varchar('code_hash', { length: 64 }).notNull().unique(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        usedAt: timestamp('used_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_link_code_user_idx: index('whatsapp_link_code_user_idx').on(table.userId)
    })
);

/** Insert shape of a `whatsapp_link_code` row. */
export type InsertWhatsappLinkCode = typeof whatsappLinkCodes.$inferInsert;
/** Select shape of a `whatsapp_link_code` row. */
export type SelectWhatsappLinkCode = typeof whatsappLinkCodes.$inferSelect;
