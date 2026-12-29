import { sql } from 'drizzle-orm';
import {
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

/**
 * Audit & security log entries table (SPEC-162).
 *
 * Persists the audit/security events emitted by `audit-logger.ts` so they are
 * queryable from the admin panel. A single table serves both families,
 * discriminated by `logType`:
 * - `'audit'`   — admin actions (billing/permission/user mutations, route mutations)
 * - `'security'`— auth events (login failures/success, lockouts, access denied, signout)
 *
 * Two admin endpoints read this table, each gated by its own permission and
 * filtering by `logType` (the route injects the discriminator — clients never
 * supply it), so AUDIT_LOG_VIEW and SECURITY_LOG_VIEW grant strictly separate
 * surfaces over the same store.
 *
 * Append-only by design: there is NO soft-delete (`deletedAt`) and NO
 * `updatedAt`. Rows are write-once. A retention purge (hard-delete) can be added
 * later as hardening — out of scope per the spec.
 *
 * Writes are fire-and-forget from the audit-logger's injected persister
 * (registered at API startup); a write failure here never breaks the logging
 * call site.
 */
export const auditLogEntries = pgTable(
    'audit_log_entries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Event family discriminator: 'audit' | 'security' */
        logType: varchar('log_type', { length: 10 }).notNull(),
        /** The AuditEventType value (e.g. 'auth.login.failed', 'billing.mutation') */
        eventType: varchar('event_type', { length: 50 }).notNull(),
        /**
         * Severity: 'critical' for CRITICAL_AUDIT_EVENTS, 'info' otherwise.
         * Analog of app_log_entries.level — powers the admin "level" filter.
         */
        severity: varchar('severity', { length: 10 }).notNull(),
        /**
         * Actor who performed the action. No foreign key by design: logs must
         * survive user deletion and a future purge must stay decoupled from the
         * users table. Null for unauthenticated security events (login attempts).
         */
        actorId: uuid('actor_id'),
        /**
         * Account the action was done on, when it is a write of a protected web route
         * (HOS-354). Equals `actorId` when the owner did it, and differs when an operator
         * did it inside the owner's account. No foreign key, for the same reason as `actorId`.
         */
        subjectId: uuid('subject_id'),
        /** `account_access_session.id` when the write was done inside another account (HOS-354). */
        accessSessionId: uuid('access_session_id'),
        /** Actor role at the time of the event (e.g. 'ADMIN', 'guest'). Nullable. */
        actorRole: varchar('actor_role', { length: 50 }),
        /**
         * Target of the action (target user id, resource id). Stored as varchar —
         * not all targets are UUIDs. Nullable.
         */
        targetId: varchar('target_id', { length: 255 }),
        /** Kind of resource an admin change touched (e.g. 'accommodations'). Null on other rows (HOS-3787). */
        entity: varchar('entity', { length: 80 }),
        /** What the admin change did (e.g. 'update', 'restore'). Null on other rows (HOS-3787). */
        action: varchar('action', { length: 80 }),
        /** NAMES of the fields sent. Never their values, neither old nor new (HOS-3787). */
        changedFields: text('changed_fields').array(),
        /**
         * On the result row of an admin change, the `id` of the intent row written before it
         * ran (HOS-3787). No foreign key: the retention purge deletes both rows in one
         * statement, whatever the order inside it.
         */
        intentId: uuid('intent_id'),
        /** Client IP for security events. Nullable. */
        ip: varchar('ip', { length: 64 }),
        /** HTTP method of the in-flight request (e.g. 'GET', 'POST'). Nullable. */
        method: varchar('method', { length: 10 }),
        /** Request / resource path (e.g. '/api/v1/admin/...'). Nullable. */
        path: text('path'),
        /** HTTP status code of the response, when applicable. Nullable. */
        statusCode: integer('status_code'),
        /** Human-readable summary of the event. */
        message: text('message').notNull(),
        /** Full redacted entry (already scrubbed by audit-logger). */
        data: jsonb('data').$type<Record<string, unknown>>(),
        /** When the event occurred. */
        loggedAt: timestamp('logged_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        /** "Browse by type + time" — primary access pattern for both endpoints */
        auditLogEntries_type_logged_idx: index('auditLogEntries_type_logged_idx').on(
            table.logType,
            table.loggedAt.desc()
        ),
        /** "Filter by event type + time" */
        auditLogEntries_event_logged_idx: index('auditLogEntries_event_logged_idx').on(
            table.eventType,
            table.loggedAt.desc()
        ),
        /** "Per-actor investigation + time" */
        auditLogEntries_actor_logged_idx: index('auditLogEntries_actor_logged_idx').on(
            table.actorId,
            table.loggedAt.desc()
        ),
        /** "What happened in this account + time" (HOS-354) */
        auditLogEntries_subject_logged_idx: index('auditLogEntries_subject_logged_idx').on(
            table.subjectId,
            table.loggedAt.desc()
        ),
        /** "What was touched in this access session" (HOS-354) */
        auditLogEntries_access_session_idx: index('auditLogEntries_access_session_idx').on(
            table.accessSessionId
        ),
        /** "What happened to this resource + time" (HOS-3787) */
        auditLogEntries_target_logged_idx: index('auditLogEntries_target_logged_idx').on(
            table.targetId,
            table.loggedAt.desc()
        ),
        /** "Which changes of this kind + time" (HOS-3787) */
        auditLogEntries_entity_action_logged_idx: index(
            'auditLogEntries_entity_action_logged_idx'
        ).on(table.entity, table.action, table.loggedAt.desc()),
        /** An intent has at most one result (HOS-3787). */
        auditLogEntries_intent_uniq: uniqueIndex('auditLogEntries_intent_uniq')
            .on(table.intentId)
            .where(sql`${table.intentId} IS NOT NULL`)
    })
);
