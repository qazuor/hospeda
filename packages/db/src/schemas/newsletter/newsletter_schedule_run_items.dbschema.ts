import { relations } from 'drizzle-orm';
import {
    boolean,
    pgTable,
    smallint,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { EntityTypePgEnum } from '../enums.dbschema.ts';
import { newsletterScheduleRuns } from './newsletter_schedule_runs.dbschema.ts';

/** Delivered entities by stable block key, used as the dedup history. */
export const newsletterScheduleRunItems = pgTable(
    'newsletter_schedule_run_items',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runId: uuid('run_id')
            .notNull()
            .references(() => newsletterScheduleRuns.id, { onDelete: 'cascade' }),
        blockKey: varchar('block_key', { length: 64 }).notNull(),
        entityType: EntityTypePgEnum('entity_type').notNull(),
        entityId: uuid('entity_id').notNull(),
        position: smallint('position').notNull(),
        isRepeat: boolean('is_repeat').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => [
        uniqueIndex('newsletter_schedule_run_items_entity_uniq').on(
            table.runId,
            table.blockKey,
            table.entityId
        )
    ]
);

/** Run that owns the delivered item. */
export const newsletterScheduleRunItemsRelations = relations(
    newsletterScheduleRunItems,
    ({ one }) => ({
        run: one(newsletterScheduleRuns, {
            fields: [newsletterScheduleRunItems.runId],
            references: [newsletterScheduleRuns.id]
        })
    })
);

/** Insertable delivered item. */
export type InsertNewsletterScheduleRunItem = typeof newsletterScheduleRunItems.$inferInsert;
/** Selected delivered item. */
export type SelectNewsletterScheduleRunItem = typeof newsletterScheduleRunItems.$inferSelect;
