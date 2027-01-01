CREATE TYPE "public"."calendar_event_scope_enum" AS ENUM('ALL', 'BUSY_ONLY');--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD COLUMN "event_scope" "calendar_event_scope_enum" DEFAULT 'ALL' NOT NULL;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD COLUMN "external_calendar_name" varchar(255);--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD COLUMN "last_error_kind" varchar(16);