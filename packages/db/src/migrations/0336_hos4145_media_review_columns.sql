ALTER TABLE "accommodation_media" ADD COLUMN "uploaded_by_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD COLUMN "reviewed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "experience_media" ADD COLUMN "uploaded_by_id" uuid;--> statement-breakpoint
ALTER TABLE "experience_media" ADD COLUMN "reviewed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "experience_media" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "experience_media" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "venue_media" ADD COLUMN "uploaded_by_id" uuid;--> statement-breakpoint
ALTER TABLE "venue_media" ADD COLUMN "reviewed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "venue_media" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_media" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD CONSTRAINT "accommodation_media_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD CONSTRAINT "accommodation_media_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_media" ADD CONSTRAINT "experience_media_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_media" ADD CONSTRAINT "experience_media_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_media" ADD CONSTRAINT "venue_media_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_media" ADD CONSTRAINT "venue_media_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accommodationMedia_pendingReview_idx" ON "accommodation_media" USING btree ("created_at") WHERE moderation_state = 'PENDING' AND deleted_at IS NULL AND state = 'visible';--> statement-breakpoint
CREATE INDEX "experienceMedia_pendingReview_idx" ON "experience_media" USING btree ("created_at") WHERE moderation_state = 'PENDING' AND deleted_at IS NULL AND state = 'visible';--> statement-breakpoint
CREATE INDEX "venueMedia_pendingReview_idx" ON "venue_media" USING btree ("created_at") WHERE moderation_state = 'PENDING' AND deleted_at IS NULL AND state = 'visible';