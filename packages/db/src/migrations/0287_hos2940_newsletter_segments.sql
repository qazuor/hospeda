ALTER TABLE "newsletter_campaigns" ADD COLUMN "segment_key" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "newsletter_campaigns" ADD COLUMN "soft_cap_ignored" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_versions" ADD COLUMN "segment_by" text;--> statement-breakpoint
CREATE UNIQUE INDEX "newsletter_campaigns_run_locale_segment_uniq" ON "newsletter_campaigns" USING btree ("run_id","locale_filter","segment_key");