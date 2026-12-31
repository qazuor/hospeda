ALTER TABLE "accommodation_media" ADD COLUMN "is_cover_proposal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experience_media" ADD COLUMN "is_cover_proposal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_media" ADD COLUMN "is_cover_proposal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "accommodation_media_cover_proposal_idx" ON "accommodation_media" USING btree ("accommodation_id") WHERE is_cover_proposal AND moderation_state = 'PENDING' AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "experience_media_cover_proposal_idx" ON "experience_media" USING btree ("experience_id") WHERE is_cover_proposal AND moderation_state = 'PENDING' AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "venue_media_cover_proposal_idx" ON "venue_media" USING btree ("venue_id") WHERE is_cover_proposal AND moderation_state = 'PENDING' AND deleted_at IS NULL;