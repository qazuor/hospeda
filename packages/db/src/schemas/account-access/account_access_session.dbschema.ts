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
import { accountAccessGrants } from './account_access_grant.dbschema.ts';

/** Why an access session ended. */
export const ACCOUNT_ACCESS_END_REASONS = ['EXIT', 'EXPIRED', 'REVOKED'] as const;
export type AccountAccessEndReason = (typeof ACCOUNT_ACCESS_END_REASONS)[number];

/**
 * `account_access_session` — one stay of an operator inside a customer's account
 * (HOS-354 §6.3). It is the source of truth of that session: every request re-reads it,
 * so closing the row cuts the access even if the cookie still looks valid.
 */
export const accountAccessSessions = pgTable(
    'account_access_session',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Better Auth session id. No FK: this record outlives the session row. */
        sessionId: text('session_id').notNull(),
        /** The operator's own session. When it ends, so does the stay. No FK, like `sessionId`. */
        operatorSessionId: text('operator_session_id').notNull(),
        /** Who is really at the keyboard. */
        actorUserId: uuid('actor_user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** Whose account it is. */
        subjectUserId: uuid('subject_user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** Grant used to enter. Null when the actor entered with `ACCOUNT_ACT_AS_MANAGE`. */
        grantId: uuid('grant_id').references(() => accountAccessGrants.id, {
            onDelete: 'cascade'
        }),
        reason: text('reason').notNull(),
        startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
        /** Hard end. Activity never extends it. */
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        endedAt: timestamp('ended_at', { withTimezone: true }),
        endReason: varchar('end_reason', { length: 16 }).$type<AccountAccessEndReason>()
    },
    (table) => ({
        account_access_session_session_uidx: uniqueIndex('account_access_session_session_uidx').on(
            table.sessionId
        ),
        account_access_session_subject_idx: index('account_access_session_subject_idx').on(
            table.subjectUserId,
            table.startedAt.desc()
        ),
        account_access_session_actor_idx: index('account_access_session_actor_idx').on(
            table.actorUserId,
            table.startedAt.desc()
        ),
        account_access_session_grant_idx: index('account_access_session_grant_idx').on(
            table.grantId
        ),
        account_access_session_end_reason_check: check(
            'account_access_session_end_reason_check',
            sql`${table.endReason} IS NULL OR ${table.endReason} IN (${quotedList(ACCOUNT_ACCESS_END_REASONS)})`
        ),
        account_access_session_ended_check: check(
            'account_access_session_ended_check',
            sql`(${table.endedAt} IS NULL) = (${table.endReason} IS NULL)`
        ),
        account_access_session_not_self_check: check(
            'account_access_session_not_self_check',
            sql`${table.actorUserId} <> ${table.subjectUserId}`
        )
    })
);
