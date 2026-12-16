import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { SlugRedirectEntityTypePgEnum } from '../enums.dbschema.ts';

/**
 * Retired slugs of slug-addressed content entities (HOS-3080).
 *
 * When an accommodation, destination, event, post, venue or experience changes
 * its slug, the slug it had BEFORE the update is recorded here, in the same
 * transaction as the update. The public detail page, on a not-found, asks the
 * resolver whether the requested slug is a retired one and answers `301` to the
 * entity's CURRENT slug instead of `404` — so ranking earned by the old URL and
 * links already handed out (search engines, AI assistants) keep working.
 *
 * ## Shape decisions
 *
 * - **No FK on `entity_id`.** The six entities live in six tables; a
 *   polymorphic reference cannot carry a single foreign key. The resolver reads
 *   the entity through its service with a guest actor, so a row pointing at a
 *   deleted or unpublished entity simply resolves to nothing.
 * - **Unique `(entity_type, old_slug)`.** One retired slug maps to exactly one
 *   entity per type. If a second entity later retires the same slug, the row is
 *   upserted to the newer owner — the most recent use of a URL is the one a
 *   visitor most plausibly means.
 * - **Only `old_slug` is stored, never the new one.** Rename chains (`a → b →
 *   c`) resolve in one hop because the resolver always answers with the
 *   entity's slug as it stands now; storing "the next link" would force a walk.
 * - **Append/upsert only, no soft delete.** A row is a fact about a URL that
 *   once existed; there is nothing to restore.
 */
export const entitySlugHistory = pgTable(
    'entity_slug_history',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Which of the six slug-addressed entities the slug belonged to. */
        entityType: SlugRedirectEntityTypePgEnum('entity_type').notNull(),
        /** The entity that owned `old_slug`; its CURRENT slug is the redirect target. */
        entityId: uuid('entity_id').notNull(),
        /** The slug the entity had before a rename. */
        oldSlug: text('old_slug').notNull(),
        /** When the slug was retired (refreshed when the row moves to a new owner). */
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        /** The resolver's lookup key, and the upsert's conflict target. */
        entitySlugHistory_type_old_slug_uniq: uniqueIndex(
            'entitySlugHistory_type_old_slug_uniq'
        ).on(table.entityType, table.oldSlug),
        /** "Every retired slug of entity X" (diagnostics, cleanup on hard delete). */
        entitySlugHistory_entity_idx: index('entitySlugHistory_entity_idx').on(
            table.entityType,
            table.entityId
        )
    })
);

/** Row read from `entity_slug_history`. */
export type SelectEntitySlugHistory = typeof entitySlugHistory.$inferSelect;
/** Row written to `entity_slug_history`. */
export type InsertEntitySlugHistory = typeof entitySlugHistory.$inferInsert;
