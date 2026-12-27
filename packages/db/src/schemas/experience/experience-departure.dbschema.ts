import type { AdminInfoType } from '@repo/schemas';
import { EXPERIENCE_DEPARTURE_STATUSES } from '@repo/schemas';
import {
    boolean,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { experienceGuides } from './experience-guide.dbschema.ts';
import { experiences } from './experiences.dbschema.ts';

/** Display state of an outing, independent of its informative capacity. */
export const experienceDepartureStatus = pgEnum(
    'experience_departure_status',
    EXPERIENCE_DEPARTURE_STATUSES
);

/** Scheduled outings owned through their parent experience. */
export const experienceDepartures = pgTable(
    'experience_departures',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        experienceId: uuid('experience_id')
            .notNull()
            .references(() => experiences.id, { onDelete: 'cascade' }),
        startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
        capacity: integer('capacity'),
        status: experienceDepartureStatus('status').default('SCHEDULED').notNull(),
        notes: varchar('notes', { length: 300 }),
        /** The owner marked it full by hand; confirmed seats can also make it FULL. */
        manuallyFull: boolean('manually_full').default(false).notNull(),
        guideId: uuid('guide_id').references(() => experienceGuides.id, { onDelete: 'set null' }),
        adminInfo: jsonb('admin_info').$type<AdminInfoType>(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => [
        index('experience_departures_experience_starts_idx').on(table.experienceId, table.startsAt),
        index('experience_departures_guide_idx').on(table.guideId)
    ]
);

/** Persisted departure row. */
export type ExperienceDepartureRow = typeof experienceDepartures.$inferSelect;
