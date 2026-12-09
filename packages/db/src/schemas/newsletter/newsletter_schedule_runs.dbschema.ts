import { relations } from 'drizzle-orm';
import {
    boolean,
    foreignKey,
    index,
    jsonb,
    pgTable,
    timestamp,
    unique,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { NewsletterScheduleRunStatusPgEnum } from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { newsletterScheduleRunItems } from './newsletter_schedule_run_items.dbschema.ts';
import { newsletterScheduleVersions } from './newsletter_schedule_versions.dbschema.ts';
import { newsletterSchedules } from './newsletter_schedules.dbschema.ts';

/** Durable history of each claimed, skipped or dispatched schedule slot. */
export const newsletterScheduleRuns = pgTable(
    'newsletter_schedule_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => newsletterSchedules.id, { onDelete: 'restrict' }),
        versionId: uuid('version_id').notNull(),
        slotAt: timestamp('slot_at', { withTimezone: true }).notNull(),
        status: NewsletterScheduleRunStatusPgEnum('status').notNull(),
        statusReason: varchar('status_reason', { length: 40 }),
        isLate: boolean('is_late').notNull().default(false),
        claimToken: uuid('claim_token').notNull(),
        claimedAt: timestamp('claimed_at', { withTimezone: true }).defaultNow().notNull(),
        generatedAt: timestamp('generated_at', { withTimezone: true }),
        reviewDeadlineAt: timestamp('review_deadline_at', { withTimezone: true }),
        reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
        approvedAt: timestamp('approved_at', { withTimezone: true }),
        sentAt: timestamp('sent_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
        report: jsonb('report').notNull().default({}),
        warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => [
        foreignKey({
            name: 'newsletter_schedule_runs_version_owner_fk',
            columns: [table.scheduleId, table.versionId],
            foreignColumns: [newsletterScheduleVersions.scheduleId, newsletterScheduleVersions.id]
        }).onDelete('restrict'),
        unique('newsletter_schedule_runs_owner_uniq').on(table.scheduleId, table.id),
        uniqueIndex('newsletter_schedule_runs_slot_uniq').on(table.scheduleId, table.slotAt),
        index('newsletter_schedule_runs_status_slot_idx').on(table.status, table.slotAt),
        index('newsletter_schedule_runs_schedule_status_slot_idx').on(
            table.scheduleId,
            table.status,
            table.slotAt
        )
    ]
);

/** Template, captured version, review actor and dedup history of a run. */
export const newsletterScheduleRunsRelations = relations(
    newsletterScheduleRuns,
    ({ one, many }) => ({
        schedule: one(newsletterSchedules, {
            fields: [newsletterScheduleRuns.scheduleId],
            references: [newsletterSchedules.id]
        }),
        version: one(newsletterScheduleVersions, {
            fields: [newsletterScheduleRuns.scheduleId, newsletterScheduleRuns.versionId],
            references: [newsletterScheduleVersions.scheduleId, newsletterScheduleVersions.id]
        }),
        approver: one(users, {
            fields: [newsletterScheduleRuns.approvedBy],
            references: [users.id]
        }),
        items: many(newsletterScheduleRunItems)
    })
);

/** Insertable schedule run. */
export type InsertNewsletterScheduleRun = typeof newsletterScheduleRuns.$inferInsert;
/** Selected schedule run. */
export type SelectNewsletterScheduleRun = typeof newsletterScheduleRuns.$inferSelect;
