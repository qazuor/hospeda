CREATE TABLE "experience_video_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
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
CREATE TABLE "venue_video_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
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
ALTER TABLE "experience_video_asset" ADD CONSTRAINT "experience_video_asset_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_video_asset" ADD CONSTRAINT "experience_video_asset_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_video_asset" ADD CONSTRAINT "venue_video_asset_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_video_asset" ADD CONSTRAINT "venue_video_asset_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_experience_video_asset_live_slot" ON "experience_video_asset" USING btree ("experience_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_experience_video_asset_provider_public_id" ON "experience_video_asset" USING btree ("provider_public_id");--> statement-breakpoint
CREATE INDEX "experience_video_asset_review_queue_idx" ON "experience_video_asset" USING btree ("moderation_state","created_at") WHERE deleted_at IS NULL AND processing_state = 'READY';--> statement-breakpoint
CREATE INDEX "experience_video_asset_cleanup_queue_idx" ON "experience_video_asset" USING btree ("provider_deletion_pending_at") WHERE provider_deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_venue_video_asset_live_slot" ON "venue_video_asset" USING btree ("venue_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_venue_video_asset_provider_public_id" ON "venue_video_asset" USING btree ("provider_public_id");--> statement-breakpoint
CREATE INDEX "venue_video_asset_review_queue_idx" ON "venue_video_asset" USING btree ("moderation_state","created_at") WHERE deleted_at IS NULL AND processing_state = 'READY';--> statement-breakpoint
CREATE INDEX "venue_video_asset_cleanup_queue_idx" ON "venue_video_asset" USING btree ("provider_deletion_pending_at") WHERE provider_deleted_at IS NULL;