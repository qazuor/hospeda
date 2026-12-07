CREATE TYPE "public"."accommodation_video_processing_state_enum" AS ENUM('RESERVED', 'READY', 'FAILED');--> statement-breakpoint
CREATE TABLE "accommodation_video_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"accommodation_id" uuid NOT NULL,
	"provider_public_id" text NOT NULL,
	"processing_state" "accommodation_video_processing_state_enum" DEFAULT 'RESERVED' NOT NULL,
	"moderation_state" "moderation_status_enum" DEFAULT 'PENDING' NOT NULL,
	"bytes" integer,
	"duration_ms" integer,
	"width" integer,
	"height" integer,
	"reviewed_by_id" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	"upload_ended_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"provider_deletion_pending_at" timestamp with time zone,
	"provider_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accommodation_video_asset" ADD CONSTRAINT "accommodation_video_asset_accommodation_id_accommodations_id_fk" FOREIGN KEY ("accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_video_asset" ADD CONSTRAINT "accommodation_video_asset_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_accommodation_video_asset_live_slot" ON "accommodation_video_asset" USING btree ("accommodation_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_accommodation_video_asset_provider_public_id" ON "accommodation_video_asset" USING btree ("provider_public_id");--> statement-breakpoint
CREATE INDEX "accommodation_video_asset_review_queue_idx" ON "accommodation_video_asset" USING btree ("moderation_state","created_at") WHERE deleted_at IS NULL AND processing_state = 'READY';--> statement-breakpoint
CREATE INDEX "accommodation_video_asset_cleanup_queue_idx" ON "accommodation_video_asset" USING btree ("provider_deletion_pending_at") WHERE provider_deleted_at IS NULL;