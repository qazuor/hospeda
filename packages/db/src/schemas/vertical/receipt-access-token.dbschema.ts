import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { receipts } from './receipt.dbschema.ts';

/**
 * Capability link behind the «Ver recibo» button of the payment email (HOS-2765).
 *
 * The raw token travels only in the email; this table keeps its SHA-256 hash, so
 * a database read cannot replay a link. A token opens exactly one receipt,
 * read-only, and never starts a session. It is revocable (`revokedAt`) and
 * expires (`expiresAt`); within that window it can be used more than once. A token
 * is worthless without its receipt or its user, so both FKs cascade on delete.
 */
export const receiptAccessTokens = pgTable(
    'receipt_access_token',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** the one receipt this token opens */
        receiptId: uuid('receipt_id')
            .notNull()
            .references(() => receipts.id, { onDelete: 'cascade' }),
        /** the receipt's owner at issue time; the read is scoped to this user */
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** SHA-256 (hex) of the raw token; the raw value is never stored here */
        tokenHash: text('token_hash').notNull().unique('uq_receipt_access_token_hash'),
        /** after this instant the token answers «not found» */
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        /** set to revoke the link before it expires */
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        byReceipt: index('idx_receipt_access_token_receipt').on(t.receiptId)
    })
);

/** Insert shape for a receipt access token. */
export type InsertReceiptAccessToken = typeof receiptAccessTokens.$inferInsert;
/** Select shape for a receipt access token. */
export type SelectReceiptAccessToken = typeof receiptAccessTokens.$inferSelect;
