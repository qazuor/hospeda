import type { TiptapDocument } from '@repo/schemas';
import { relations } from 'drizzle-orm';
import { jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { newsletterScheduleVersions } from './newsletter_schedule_versions.dbschema.ts';

/** One localized newsletter body per immutable version. */
export const newsletterScheduleBodies = pgTable(
    'newsletter_schedule_bodies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        versionId: uuid('version_id')
            .notNull()
            .references(() => newsletterScheduleVersions.id, { onDelete: 'cascade' }),
        locale: varchar('locale', { length: 2 }).notNull(),
        subject: varchar('subject', { length: 120 }).notNull(),
        publicName: varchar('public_name', { length: 80 }).notNull(),
        bodyJson: jsonb('body_json').$type<TiptapDocument>().notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => [
        uniqueIndex('newsletter_schedule_bodies_locale_uniq').on(table.versionId, table.locale)
    ]
);

/** Immutable version that owns the localized body. */
export const newsletterScheduleBodiesRelations = relations(newsletterScheduleBodies, ({ one }) => ({
    version: one(newsletterScheduleVersions, {
        fields: [newsletterScheduleBodies.versionId],
        references: [newsletterScheduleVersions.id]
    })
}));

/** Insertable localized body. */
export type InsertNewsletterScheduleBody = typeof newsletterScheduleBodies.$inferInsert;
/** Selected localized body. */
export type SelectNewsletterScheduleBody = typeof newsletterScheduleBodies.$inferSelect;
