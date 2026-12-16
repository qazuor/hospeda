import { index, integer, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';

/** One admitted menu translation operation and one unit of monthly translation quota. */
export const venueMenuTranslationOperation = pgTable(
    'venue_menu_translation_operation',
    {
        ownerId: uuid('owner_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        // Keep the quota receipt even if its listing is purged during the month.
        venueId: uuid('venue_id').notNull(),
        operationId: uuid('operation_id').notNull(),
        rows: integer('rows').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull()
    },
    (table) => [
        primaryKey({ columns: [table.ownerId, table.venueId, table.operationId] }),
        index('venue_menu_translate_owner_created_idx').on(table.ownerId, table.createdAt)
    ]
);
