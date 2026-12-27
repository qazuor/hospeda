import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';

/** An owner's guide team (HOS-1040). A guide is a name, not a Hospeda account. */
export const experienceGuides = pgTable(
    'experience_guide',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        ownerId: uuid('owner_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        name: varchar('name', { length: 80 }).notNull(),
        photoUrl: text('photo_url'),
        photoPublicId: text('photo_public_id'),
        languages: text('languages').array().notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => [
        index('experience_guide_owner_idx').on(table.ownerId).where(sql`deleted_at IS NULL`)
    ]
);

/** Persisted guide row. */
export type ExperienceGuideRow = typeof experienceGuides.$inferSelect;
