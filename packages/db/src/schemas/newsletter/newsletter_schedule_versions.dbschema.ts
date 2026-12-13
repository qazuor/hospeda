import type { DynamicBlockConfig } from '@repo/schemas';
import { relations } from 'drizzle-orm';
import {
    integer,
    jsonb,
    pgTable,
    smallint,
    text,
    timestamp,
    unique,
    uniqueIndex,
    uuid
} from 'drizzle-orm/pg-core';
import {
    NewsletterContentTypePgEnum,
    NewsletterScheduleSendModePgEnum,
    NewsletterSoftCapPolicyPgEnum
} from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { newsletterScheduleBodies } from './newsletter_schedule_bodies.dbschema.ts';
import { newsletterSchedules } from './newsletter_schedules.dbschema.ts';

/** Immutable content and operational settings for a template version. */
export const newsletterScheduleVersions = pgTable(
    'newsletter_schedule_versions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => newsletterSchedules.id, { onDelete: 'restrict' }),
        versionNumber: integer('version_number').notNull(),
        sendMode: NewsletterScheduleSendModePgEnum('send_mode').notNull(),
        softCapPolicy: NewsletterSoftCapPolicyPgEnum('soft_cap_policy')
            .notNull()
            .default('respect'),
        contentType: NewsletterContentTypePgEnum('content_type').notNull(),
        segmentBy: text('segment_by', { enum: ['roles'] }),
        enabledLocales: text('enabled_locales').array().notNull(),
        catchUpWindowHours: smallint('catch_up_window_hours').notNull(),
        reviewWindowHours: smallint('review_window_hours'),
        blocks: jsonb('blocks').$type<DynamicBlockConfig[]>().notNull().default([]),
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => [
        unique('newsletter_schedule_versions_owner_uniq').on(table.scheduleId, table.id),
        uniqueIndex('newsletter_schedule_versions_number_uniq').on(
            table.scheduleId,
            table.versionNumber
        )
    ]
);

/** Owning template, author and localized bodies of a version. */
export const newsletterScheduleVersionsRelations = relations(
    newsletterScheduleVersions,
    ({ one, many }) => ({
        schedule: one(newsletterSchedules, {
            fields: [newsletterScheduleVersions.scheduleId],
            references: [newsletterSchedules.id],
            relationName: 'scheduleVersions'
        }),
        creator: one(users, {
            fields: [newsletterScheduleVersions.createdBy],
            references: [users.id]
        }),
        bodies: many(newsletterScheduleBodies)
    })
);

/** Insertable immutable version. */
export type InsertNewsletterScheduleVersion = typeof newsletterScheduleVersions.$inferInsert;
/** Selected immutable version. */
export type SelectNewsletterScheduleVersion = typeof newsletterScheduleVersions.$inferSelect;
