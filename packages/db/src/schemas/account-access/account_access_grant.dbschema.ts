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
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';

/** How a grant came to exist: asked by the operator, given by a manager, or by creating the account. */
export const ACCOUNT_ACCESS_GRANT_ORIGINS = ['REQUESTED', 'ASSIGNED', 'CREATED'] as const;
export type AccountAccessGrantOrigin = (typeof ACCOUNT_ACCESS_GRANT_ORIGINS)[number];

/** State of a grant. Only `APPROVED` and unexpired lets the grantee in. */
export const ACCOUNT_ACCESS_GRANT_STATUSES = [
    'PENDING',
    'APPROVED',
    'REJECTED',
    'REVOKED'
] as const;
export type AccountAccessGrantStatus = (typeof ACCOUNT_ACCESS_GRANT_STATUSES)[number];

/**
 * `account_access_grant` — who may enter whose account in the web (HOS-354 §6.2).
 *
 * A row starts as a request (`PENDING`) or directly as an approved assignment, and is
 * never deleted by the application: a rejection or a revocation is a state.
 * `subject_user_id` is null while the requested email matches no account; the operator is
 * never told so.
 */
export const accountAccessGrants = pgTable(
    'account_access_grant',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        granteeUserId: uuid('grantee_user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        subjectUserId: uuid('subject_user_id').references(() => users.id, { onDelete: 'cascade' }),
        /** Email the operator typed, lowercased. Kept so a manager can see what was asked. */
        requestedEmail: text('requested_email').notNull(),
        origin: varchar('origin', { length: 16 }).$type<AccountAccessGrantOrigin>().notNull(),
        status: varchar('status', { length: 16 }).$type<AccountAccessGrantStatus>().notNull(),
        reason: text('reason').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        decidedById: uuid('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
        decidedAt: timestamp('decided_at', { withTimezone: true }),
        /** When an approved access stops working. Null means until revoked. */
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        revokedById: uuid('revoked_by_id').references(() => users.id, { onDelete: 'set null' }),
        revokedAt: timestamp('revoked_at', { withTimezone: true })
    },
    (table) => ({
        account_access_grant_pending_uidx: uniqueIndex('account_access_grant_pending_uidx')
            .on(table.granteeUserId, table.requestedEmail)
            .where(sql`${table.status} = 'PENDING'`),
        account_access_grant_live_uidx: uniqueIndex('account_access_grant_live_uidx')
            .on(table.granteeUserId, table.subjectUserId)
            .where(sql`${table.status} = 'APPROVED'`),
        account_access_grant_subject_idx: index('account_access_grant_subject_idx').on(
            table.subjectUserId
        ),
        account_access_grant_status_idx: index('account_access_grant_status_idx').on(
            table.status,
            table.createdAt
        ),
        account_access_grant_origin_check: check(
            'account_access_grant_origin_check',
            sql`${table.origin} IN (${quotedList(ACCOUNT_ACCESS_GRANT_ORIGINS)})`
        ),
        account_access_grant_status_check: check(
            'account_access_grant_status_check',
            sql`${table.status} IN (${quotedList(ACCOUNT_ACCESS_GRANT_STATUSES)})`
        ),
        account_access_grant_approved_subject_check: check(
            'account_access_grant_approved_subject_check',
            sql`${table.status} <> 'APPROVED' OR ${table.subjectUserId} IS NOT NULL`
        ),
        account_access_grant_not_self_check: check(
            'account_access_grant_not_self_check',
            sql`${table.subjectUserId} IS NULL OR ${table.subjectUserId} <> ${table.granteeUserId}`
        )
    })
);
