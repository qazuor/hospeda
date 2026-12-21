import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    index,
    pgTable,
    primaryKey,
    timestamp,
    uniqueIndex,
    uuid
} from 'drizzle-orm/pg-core';
import { destinations } from '../destination/destination.dbschema.ts';
import { experiences } from './experiences.dbschema.ts';

/**
 * Experience <-> Destination join table (M2M, HOS-2640).
 *
 * An experience can be offered in several destinations (an excursion that
 * leaves Colon and passes through Concepcion del Uruguay). Exactly one row per
 * experience is the PRIMARY one (`is_primary`): the experience's base, used by
 * the detail page, breadcrumb and JSON-LD. The rest are additional destinations
 * where the experience also shows up in the destination listing.
 *
 * `experiences.destination_id` is KEPT as the denormalized primary
 * (expand/contract, it is not dropped in this release) and stays the source of
 * truth for which destination is primary. A trigger (extras carril, file
 * `069-hos2640-experience-destination.constraints.sql`) mirrors it into this
 * table on every insert/update, and a second trigger caps the rows per
 * experience at 5 (primary + up to 4 additional, owner decision 20/12).
 *
 * The one-primary-per-experience rule is the partial unique index below.
 */
export const rExperienceDestination = pgTable(
    'r_experience_destination',
    {
        experienceId: uuid('experience_id')
            .notNull()
            .references(() => experiences.id, { onDelete: 'cascade' }),
        destinationId: uuid('destination_id')
            .notNull()
            .references(() => destinations.id, { onDelete: 'cascade' }),
        /** True for the experience's base destination (mirrors `experiences.destination_id`). */
        isPrimary: boolean('is_primary').notNull().default(false),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => ({
        pk: primaryKey({ columns: [table.experienceId, table.destinationId] }),
        destinationId_idx: index('r_experience_destination_destinationId_idx').on(
            table.destinationId
        ),
        onePrimaryPerExperience_idx: uniqueIndex('r_experience_destination_onePrimary_idx')
            .on(table.experienceId)
            .where(sql`${table.isPrimary}`)
    })
);

export const rExperienceDestinationRelations = relations(rExperienceDestination, ({ one }) => ({
    experience: one(experiences, {
        fields: [rExperienceDestination.experienceId],
        references: [experiences.id]
    }),
    destination: one(destinations, {
        fields: [rExperienceDestination.destinationId],
        references: [destinations.id]
    })
}));

/** Type-inferred insert type for r_experience_destination rows. */
export type InsertRExperienceDestination = typeof rExperienceDestination.$inferInsert;
/** Type-inferred select type for r_experience_destination rows. */
export type SelectRExperienceDestination = typeof rExperienceDestination.$inferSelect;
