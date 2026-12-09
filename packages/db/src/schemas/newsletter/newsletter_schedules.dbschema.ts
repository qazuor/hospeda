import { relations } from 'drizzle-orm';
import {
    type AnyPgColumn,
    boolean,
    foreignKey,
    index,
    integer,
    type PgTableExtraConfigValue,
    pgTable,
    smallint,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import {
    NewsletterScheduleFrequencyPgEnum,
    NewsletterScheduleStatePgEnum
} from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { newsletterScheduleVersions } from './newsletter_schedule_versions.dbschema.ts';

/** Mutable recurrence and lifecycle state of a newsletter template. */
export const newsletterSchedules = pgTable(
    'newsletter_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: varchar('name', { length: 120 }).notNull(),
        state: NewsletterScheduleStatePgEnum('state').notNull().default('paused'),
        frequency: NewsletterScheduleFrequencyPgEnum('frequency').notNull(),
        timeOfDayMinutes: smallint('time_of_day_minutes').notNull(),
        weekday: smallint('weekday'),
        dayOfMonth: smallint('day_of_month'),
        currentVersionId: uuid('current_version_id'),
        nextSlotAt: timestamp('next_slot_at', { withTimezone: true }),
        nextActionAt: timestamp('next_action_at', { withTimezone: true }),
        skipNextRun: boolean('skip_next_run').notNull().default(false),
        skipUntil: timestamp('skip_until', { withTimezone: true }),
        endsAt: timestamp('ends_at', { withTimezone: true }),
        maxEditions: integer('max_editions'),
        editionsSent: integer('editions_sent').notNull().default(0),
        activatedAt: timestamp('activated_at', { withTimezone: true }),
        pausedAt: timestamp('paused_at', { withTimezone: true }),
        endedAt: timestamp('ended_at', { withTimezone: true }),
        endedReason: varchar('ended_reason', { length: 32 }),
        duplicatedFromId: uuid('duplicated_from_id').references(
            (): AnyPgColumn => newsletterSchedules.id,
            { onDelete: 'set null' }
        ),
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true })
    },
    // The lazy, explicitly typed callback breaks the inference cycle with versions.schedule_id.
    (table): PgTableExtraConfigValue[] => [
        foreignKey({
            name: 'newsletter_schedules_current_version_owner_fk',
            columns: [table.id, table.currentVersionId],
            foreignColumns: [newsletterScheduleVersions.scheduleId, newsletterScheduleVersions.id]
        }).onDelete('restrict'),
        index('newsletter_schedules_state_next_action_idx').on(table.state, table.nextActionAt),
        index('newsletter_schedules_created_by_idx').on(table.createdBy)
    ]
);

/** Schedule author and version relations. */
export const newsletterSchedulesRelations = relations(newsletterSchedules, ({ one, many }) => ({
    creator: one(users, { fields: [newsletterSchedules.createdBy], references: [users.id] }),
    currentVersion: one(newsletterScheduleVersions, {
        fields: [newsletterSchedules.id, newsletterSchedules.currentVersionId],
        references: [newsletterScheduleVersions.scheduleId, newsletterScheduleVersions.id],
        relationName: 'currentVersion'
    }),
    versions: many(newsletterScheduleVersions, { relationName: 'scheduleVersions' }),
    duplicatedFrom: one(newsletterSchedules, {
        fields: [newsletterSchedules.duplicatedFromId],
        references: [newsletterSchedules.id]
    })
}));

/** Insertable schedule row. */
export type InsertNewsletterSchedule = typeof newsletterSchedules.$inferInsert;
/** Selected schedule row. */
export type SelectNewsletterSchedule = typeof newsletterSchedules.$inferSelect;
