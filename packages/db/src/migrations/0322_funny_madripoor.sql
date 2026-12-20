ALTER TABLE "venue_events" ADD COLUMN "new_notice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "new_notice_recipients" integer;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "suspended_for_date" date;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "notified_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "change_touched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "last_change_notice_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "venueEvents_newNoticePending_idx" ON "venue_events" USING btree ("venue_id") WHERE "venue_events"."new_notice_at" IS NULL AND "venue_events"."is_active";--> statement-breakpoint
CREATE INDEX "venueEvents_changeTouched_idx" ON "venue_events" USING btree ("change_touched_at") WHERE "venue_events"."change_touched_at" IS NOT NULL;
--> statement-breakpoint
UPDATE "venue_events" SET "new_notice_at" = now() WHERE "new_notice_at" IS NULL;
