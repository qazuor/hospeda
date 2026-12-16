ALTER TABLE "accommodation_reviews" ADD COLUMN "owner_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "experience_reviews" ADD COLUMN "owner_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_reviews" ADD COLUMN "owner_notified_at" timestamp with time zone;--> statement-breakpoint
-- HOS-3116: a review already public before this rule is never announced retroactively.
UPDATE "accommodation_reviews" SET "owner_notified_at" = now() WHERE "moderation_state" = 'APPROVED';--> statement-breakpoint
UPDATE "experience_reviews" SET "owner_notified_at" = now() WHERE "moderation_state" = 'APPROVED';--> statement-breakpoint
UPDATE "venue_reviews" SET "owner_notified_at" = now() WHERE "moderation_state" = 'APPROVED';
