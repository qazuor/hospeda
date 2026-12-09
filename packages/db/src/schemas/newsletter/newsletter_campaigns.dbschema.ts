import { relations } from 'drizzle-orm';
import {
    boolean,
    foreignKey,
    index,
    integer,
    jsonb,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import {
    NewsletterCampaignLocaleFilterPgEnum,
    NewsletterCampaignStatusPgEnum,
    NewsletterContentTypePgEnum
} from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { newsletterScheduleRuns } from './newsletter_schedule_runs.dbschema.ts';
import { newsletterSchedules } from './newsletter_schedules.dbschema.ts';

/**
 * Newsletter campaigns table (SPEC-101).
 *
 * A campaign is an admin-authored newsletter edition. `body_json` holds the
 * raw TipTap document JSON; the rendered HTML is computed at send time via
 * the shared renderer in @repo/utils (T-101-23) so web preview and email
 * output stay WYSIWYG-identical.
 *
 * `scheduled_for` is reserved for a future scheduled-send feature (spec §3
 * Out of Scope for MVP); no cron path consumes it yet.
 *
 * The `set_updated_at` trigger (manual SQL 0005) maintains `updated_at`.
 */
export const newsletterCampaigns = pgTable(
    'newsletter_campaigns',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        /** Internal label — never shown to subscribers. */
        title: varchar('title', { length: 120 }).notNull(),

        /** Email subject line — shown in the recipient's inbox. */
        subject: varchar('subject', { length: 120 }).notNull(),

        /** TipTap document JSON. Rendered to HTML at send time. */
        bodyJson: jsonb('body_json').notNull(),

        /** Frozen document resolved once at dispatch for consistent delivery batches. */
        resolvedBodyJson: jsonb('resolved_body_json'),

        /** When dynamic content was resolved. NULL until dispatch. */
        resolvedAt: timestamp('resolved_at', { withTimezone: true }),

        /** Lifecycle state. See NewsletterCampaignStatusEnum for transitions. */
        status: NewsletterCampaignStatusPgEnum('status').notNull().default('draft'),

        /** Audience locale filter at dispatch time. */
        localeFilter: NewsletterCampaignLocaleFilterPgEnum('locale_filter')
            .notNull()
            .default('all'),

        /**
         * Audience content-type filter at dispatch time.
         *
         * NULL → no segmentation; the campaign reaches every active subscriber
         * matching the locale filter (legacy behavior, default for back-compat
         * with pre-Phase-6 campaigns).
         *
         * Non-NULL (`offers | events | guides | productNews`) → only subscribers
         * whose `preferences[contentType]` is `true` are eligible. The dispatch
         * service threads this into
         * `NewsletterSubscriberService.getEligibleForCampaign`.
         *
         * KEEP IN SYNC with the `contentType` field on
         * `packages/schemas/src/entities/newsletter/newsletter-campaign.schema.ts`
         * and migration 0028.
         */
        contentType: NewsletterContentTypePgEnum('content_type'),

        /** Recurring schedule and slot provenance; NULL on manual campaigns. */
        scheduleId: uuid('schedule_id').references(() => newsletterSchedules.id, {
            onDelete: 'restrict'
        }),
        runId: uuid('run_id'),
        /** Hash of the visible item set; empty for unsegmented campaigns. */
        segmentKey: varchar('segment_key', { length: 64 }).notNull().default(''),

        /**
         * Number of subscribers enqueued for delivery. Set at dispatch time
         * (status → SENDING). NULL while in DRAFT.
         */
        totalRecipients: integer('total_recipients'),

        /**
         * Number of subscribers excluded by the rolling seven-day delivery cap.
         */
        totalSoftcapped: integer('total_softcapped').notNull().default(0),

        /** Whether manual dispatch bypassed the weekly cap. Templates use their run version's policy. */
        softCapIgnored: boolean('soft_cap_ignored').notNull().default(false),

        /** When the admin triggered dispatch. NULL while in DRAFT. */
        sentAt: timestamp('sent_at', { withTimezone: true }),

        /** Queue acknowledgement for the complete set of reserved scheduled deliveries. */
        enqueuedAt: timestamp('enqueued_at', { withTimezone: true }),

        /** Reserved for V2 scheduled sends. Unused in MVP. */
        scheduledFor: timestamp('scheduled_for', { withTimezone: true }),

        /**
         * Campaign attribution slug (HOS-2359): the `utm_campaign` every own-origin link
         * of this campaign carries (`<title token>-<id8>`). Set at dispatch, in the same
         * UPDATE that moves the campaign to SENDING. NULL for campaigns sent before
         * HOS-2359 and while in DRAFT; a re-batch with NULL recomputes it.
         */
        attributionSlug: varchar('attribution_slug', { length: 64 }),

        /**
         * Slug of the Umami open pixel created for this campaign at dispatch
         * (`newsletter-<attribution_slug>`, HOS-2359). NULL when Umami was unreachable,
         * the pixel key is unset, or the campaign predates HOS-2359: its emails then go
         * out without a pixel (fail-open, OD-3).
         */
        umamiPixelSlug: varchar('umami_pixel_slug', { length: 100 }),

        /** FK → users.id. Admin who created the campaign. */
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),

        // ---- Audit columns ----

        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),

        /** Soft delete — only DRAFT campaigns may be deleted (enforced at the service layer). */
        deletedAt: timestamp('deleted_at', { withTimezone: true })
    },
    (table) => ({
        /** Admin list filter + close-campaigns cron query. */
        newsletter_campaigns_status_idx: index('newsletter_campaigns_status_idx').on(table.status),

        /** Admin audit trail: campaigns by author. */
        newsletter_campaigns_created_by_idx: index('newsletter_campaigns_created_by_idx').on(
            table.createdBy
        ),
        newsletter_campaigns_schedule_idx: index('newsletter_campaigns_schedule_idx').on(
            table.scheduleId
        ),
        // PostgreSQL treats NULL run IDs as distinct, so manual campaigns are unrestricted.
        newsletter_campaigns_run_locale_segment_uniq: uniqueIndex(
            'newsletter_campaigns_run_locale_segment_uniq'
        ).on(table.runId, table.localeFilter, table.segmentKey),
        newsletter_campaigns_run_owner_fk: foreignKey({
            name: 'newsletter_campaigns_run_owner_fk',
            columns: [table.scheduleId, table.runId],
            foreignColumns: [newsletterScheduleRuns.scheduleId, newsletterScheduleRuns.id]
        }).onDelete('restrict')
    })
);

/**
 * Drizzle relations for `newsletter_campaigns`.
 *
 * The deliveries side of this relation is wired in T-101-06 when the
 * deliveries table lands. We avoid forward references here.
 */
export const newsletterCampaignsRelations = relations(newsletterCampaigns, ({ one }) => ({
    creator: one(users, {
        fields: [newsletterCampaigns.createdBy],
        references: [users.id]
    }),
    schedule: one(newsletterSchedules, {
        fields: [newsletterCampaigns.scheduleId],
        references: [newsletterSchedules.id]
    }),
    run: one(newsletterScheduleRuns, {
        fields: [newsletterCampaigns.scheduleId, newsletterCampaigns.runId],
        references: [newsletterScheduleRuns.scheduleId, newsletterScheduleRuns.id]
    })
}));

/** Type inference helpers. */
export type InsertNewsletterCampaign = typeof newsletterCampaigns.$inferInsert;
export type SelectNewsletterCampaign = typeof newsletterCampaigns.$inferSelect;
