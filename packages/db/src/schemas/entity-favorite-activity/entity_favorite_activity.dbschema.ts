/**
 * @file entity_favorite_activity.dbschema.ts
 *
 * Append-only record of every successful transition to "saved" on a listing
 * (HOS-2187). It exists because `user_bookmarks` is a SNAPSHOT: un-saving
 * soft-deletes the row, so "how many people saved my listing this week" cannot
 * be answered from it once someone undoes a save.
 *
 * ## Pseudonymous, never a user id
 *
 * `account_key` is `HMAC-SHA256(secret, 'favorite-account:' || user_id)`, so a
 * row says "an account saved this" without naming it, yet the same account maps
 * to the same key (needed to count DISTINCT accounts in a window). Rows are
 * hard-purged by the telemetry TTL cron; what survives is the monthly rollup
 * (`entity_favorite_activity_monthly_rollups`), which only holds counts.
 *
 * Lean by design, like `entity_interactions`: no audit columns, no soft delete.
 *
 * @see packages/db/src/schemas/entity-interaction/entity_interaction.dbschema.ts
 */

import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { EntityTypePgEnum } from '../enums.dbschema.ts';

export const entityFavoriteActivity = pgTable(
    'entity_favorite_activity',
    {
        /** Surrogate PK. */
        id: uuid('id').primaryKey().defaultRandom(),
        /** Listing vertical (ACCOMMODATION, VENUE or EXPERIENCE). */
        entityType: EntityTypePgEnum('entity_type').notNull(),
        /** PK of the listing. Polymorphic, so no FK (same as `entity_views.entity_id`). */
        entityId: uuid('entity_id').notNull(),
        /** Server-derived pseudonymous account key. Never the user id. */
        accountKey: text('account_key').notNull(),
        /** When the save succeeded. */
        occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        /** Panel and MCP access pattern: one listing, a time range. */
        entityFavoriteActivity_entity_occurredAt_idx: index(
            'entityFavoriteActivity_entity_occurredAt_idx'
        ).on(table.entityType, table.entityId, table.occurredAt),
        /** Vertical-wide `MIN(occurred_at)` behind "measured since" (HOS-2187). */
        entityFavoriteActivity_entityType_occurredAt_idx: index(
            'entityFavoriteActivity_entityType_occurredAt_idx'
        ).on(table.entityType, table.occurredAt),
        /** Global time-range scan of the TTL purge cron. */
        entityFavoriteActivity_occurredAt_idx: index('entityFavoriteActivity_occurredAt_idx').on(
            table.occurredAt
        )
    })
);

/** Row shape returned by SELECT queries. */
export type SelectEntityFavoriteActivity = typeof entityFavoriteActivity.$inferSelect;

/** Row shape expected by INSERT statements. */
export type InsertEntityFavoriteActivity = typeof entityFavoriteActivity.$inferInsert;
