ALTER TABLE "tourist_price_alerts" ALTER COLUMN "accommodation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tourist_price_alerts" ADD COLUMN "experience_id" uuid;--> statement-breakpoint
ALTER TABLE "tourist_price_alerts" ADD CONSTRAINT "tourist_price_alerts_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "touristPriceAlerts_experienceId_idx" ON "tourist_price_alerts" USING btree ("experience_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tourist_price_alerts_user_experience_active_unique" ON "tourist_price_alerts" USING btree ("user_id","experience_id") WHERE deleted_at IS NULL AND experience_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "tourist_price_alerts" ADD CONSTRAINT "tourist_price_alerts_exactly_one_listing" CHECK (("tourist_price_alerts"."accommodation_id" IS NULL) <> ("tourist_price_alerts"."experience_id" IS NULL));