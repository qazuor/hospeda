UPDATE "owner_promotions" SET "entity_id" = "accommodation_id" WHERE "entity_id" IS NULL AND "accommodation_id" IS NOT NULL AND "entity_type" = 'accommodation';--> statement-breakpoint
ALTER TABLE "owner_promotions" DROP CONSTRAINT "owner_promotions_accommodation_id_accommodations_id_fk";
--> statement-breakpoint
DROP INDEX "ownerPromotions_accommodationId_idx";--> statement-breakpoint
ALTER TABLE "owner_promotions" DROP COLUMN "accommodation_id";