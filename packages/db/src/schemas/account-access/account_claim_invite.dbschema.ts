import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';

/**
 * `account_claim_invite` — the single-use link a customer gets to claim an account an
 * operator created for them (HOS-354 §6.7). Only the SHA-256 digest of the token is stored.
 * At most one invite per account is live: sending another cancels the previous one.
 */
export const accountClaimInvites = pgTable(
    'account_claim_invite',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /**
         * Mailbox the link was sent to. The link proves this one and no other, so it is worth
         * nothing once the account has a different email.
         */
        email: text('email').notNull(),
        tokenDigest: text('token_digest').notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        consumedAt: timestamp('consumed_at', { withTimezone: true }),
        cancelledAt: timestamp('cancelled_at', { withTimezone: true })
    },
    (table) => ({
        account_claim_invite_token_digest_uidx: uniqueIndex(
            'account_claim_invite_token_digest_uidx'
        ).on(table.tokenDigest),
        account_claim_invite_live_uidx: uniqueIndex('account_claim_invite_live_uidx')
            .on(table.userId)
            .where(sql`${table.consumedAt} IS NULL AND ${table.cancelledAt} IS NULL`),
        account_claim_invite_user_idx: index('account_claim_invite_user_idx').on(table.userId)
    })
);
