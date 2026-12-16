ALTER TABLE "accommodation_reviews" ADD COLUMN "owner_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "experience_reviews" ADD COLUMN "owner_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_reviews" ADD COLUMN "owner_notified_at" timestamp with time zone;--> statement-breakpoint
-- HOS-3116: nothing that existed before this rule re-notifies. Every row that is NOT
-- PENDING (APPROVED and REJECTED) is marked as already announced, so a review that was
-- public (or was once and got rejected) is never announced when it is approved again.
-- PENDING rows keep NULL and notify once, when they are approved.
UPDATE "accommodation_reviews" SET "owner_notified_at" = now() WHERE "moderation_state" <> 'PENDING';--> statement-breakpoint
UPDATE "experience_reviews" SET "owner_notified_at" = now() WHERE "moderation_state" <> 'PENDING';--> statement-breakpoint
UPDATE "venue_reviews" SET "owner_notified_at" = now() WHERE "moderation_state" <> 'PENDING';
