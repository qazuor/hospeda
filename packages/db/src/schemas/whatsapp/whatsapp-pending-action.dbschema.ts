import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { integrationSqlList } from '../integration/integration-sql-list.ts';
import { users } from '../user/user.dbschema.ts';

/** How a pending write action ended (HOS-2185 spec 6.6). */
export const WHATSAPP_PENDING_ACTION_RESOLUTIONS = ['sent', 'cancelled', 'failed'] as const;

/** One value of {@link WHATSAPP_PENDING_ACTION_RESOLUTIONS}. */
export type WhatsappPendingActionResolution = (typeof WHATSAPP_PENDING_ACTION_RESOLUTIONS)[number];

/**
 * Write actions awaiting the user's confirmation (HOS-2185 T-012, OQ-3: Postgres).
 *
 * The row id is referenced by the confirm/cancel button ids. Postgres, not Redis,
 * so a confirmed write on someone's listing keeps an audit trail that survives a
 * Redis flush. Single use stays atomic with a conditional update on
 * `resolved_at IS NULL`. Expires after 10 minutes.
 */
export const whatsappPendingActions = pgTable(
    'whatsapp_pending_action',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        toolName: varchar('tool_name', { length: 100 }).notNull(),
        /** Validated tool input. */
        input: jsonb('input').$type<Record<string, unknown>>().notNull(),
        previewText: text('preview_text').notNull(),
        /** Step-1 confirmation token of a two-step tool (OQ-5). */
        confirmationToken: varchar('confirmation_token', { length: 255 }),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        resolvedAt: timestamp('resolved_at', { withTimezone: true }),
        resolution: varchar('resolution', { length: 16 }).$type<WhatsappPendingActionResolution>(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_pending_action_user_idx: index('whatsapp_pending_action_user_idx').on(
            table.userId,
            table.createdAt
        ),
        whatsapp_pending_action_resolution_check: check(
            'whatsapp_pending_action_resolution_check',
            sql`${table.resolution} IS NULL OR ${table.resolution} IN (${integrationSqlList({ values: WHATSAPP_PENDING_ACTION_RESOLUTIONS })})`
        )
    })
);

/** Insert shape of a `whatsapp_pending_action` row. */
export type InsertWhatsappPendingAction = typeof whatsappPendingActions.$inferInsert;
/** Select shape of a `whatsapp_pending_action` row. */
export type SelectWhatsappPendingAction = typeof whatsappPendingActions.$inferSelect;
