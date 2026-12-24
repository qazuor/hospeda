import {
    char,
    index,
    integer,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';

/**
 * Personal access links of the public stats page (HOS-3217 F2, §6.12).
 *
 * Each row is one link the admin issued to a prospective client: opening the
 * stats page with `#acceso=<token>` (the URL fragment, which never reaches a
 * server log) switches it to the detailed mode. The raw
 * token is NEVER stored: only its SHA-256 hex (`token_hash`) and the last four
 * characters (`token_hint`, to recognise the link in the admin list). It is
 * shown once, at creation. A link expires (`expires_at`) and can be revoked
 * (`revoked_at`); both answer the same "not found" as an unknown token. Opens are
 * counted (`first_opened_at`, `last_opened_at`, `open_count`), at most one per
 * 10 minutes. No soft delete: a revoked link is the record of the revocation.
 */
export const publicStatsAccessLinks = pgTable(
    'public_stats_access_links',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** SHA-256 (hex, 64 chars) of the raw token. */
        tokenHash: char('token_hash', { length: 64 }).notNull(),
        /** Last 4 characters of the token, for recognition only. */
        tokenHint: char('token_hint', { length: 4 }).notNull(),
        /** Prospective client or business the link was issued to. */
        label: varchar('label', { length: 120 }).notNull(),
        /** Admin who issued it. */
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        /** After this instant the token answers "not found". */
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        /** Set to revoke the link before it expires. */
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        /** Admin who revoked it. */
        revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' }),
        /** First counted opening. */
        firstOpenedAt: timestamp('first_opened_at', { withTimezone: true }),
        /** Last counted opening. */
        lastOpenedAt: timestamp('last_opened_at', { withTimezone: true }),
        /** Counted openings (at most one per 10 minutes). */
        openCount: integer('open_count').notNull().default(0)
    },
    (table) => [
        uniqueIndex('public_stats_access_links_token_hash_uq').on(table.tokenHash),
        index('public_stats_access_links_expires_at_idx').on(table.expiresAt)
    ]
);

/** Row shape returned by SELECT queries. */
export type SelectPublicStatsAccessLink = typeof publicStatsAccessLinks.$inferSelect;

/** Row shape expected by INSERT statements. */
export type InsertPublicStatsAccessLink = typeof publicStatsAccessLinks.$inferInsert;
