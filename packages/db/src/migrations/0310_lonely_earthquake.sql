ALTER TABLE "accommodation_external_listings" ALTER COLUMN "accommodation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "accommodation_external_reputation" ALTER COLUMN "accommodation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "accommodation_external_listings" ADD COLUMN "venue_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_external_listings" ADD COLUMN "experience_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_external_reputation" ADD COLUMN "venue_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_external_reputation" ADD COLUMN "experience_id" uuid;--> statement-breakpoint
ALTER TABLE "experiences" ADD COLUMN "show_external_reputation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experiences" ADD COLUMN "external_reputation_toggle_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "experiences" ADD COLUMN "external_reputation_auto_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "show_external_reputation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "external_reputation_toggle_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "external_reputation_auto_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accommodation_external_listings" ADD CONSTRAINT "accommodation_external_listings_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_external_listings" ADD CONSTRAINT "accommodation_external_listings_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_external_reputation" ADD CONSTRAINT "accommodation_external_reputation_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_external_reputation" ADD CONSTRAINT "accommodation_external_reputation_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accommodation_external_listings_venue_id_idx" ON "accommodation_external_listings" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "accommodation_external_listings_experience_id_idx" ON "accommodation_external_listings" USING btree ("experience_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accommodation_external_listings_venue_platform_uniq" ON "accommodation_external_listings" USING btree ("venue_id","platform") WHERE "accommodation_external_listings"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "accommodation_external_listings_experience_platform_uniq" ON "accommodation_external_listings" USING btree ("experience_id","platform") WHERE "accommodation_external_listings"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "accommodation_external_reputation_venue_id_idx" ON "accommodation_external_reputation" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "accommodation_external_reputation_experience_id_idx" ON "accommodation_external_reputation" USING btree ("experience_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accommodation_external_reputation_venue_platform_uniq" ON "accommodation_external_reputation" USING btree ("venue_id","platform");--> statement-breakpoint
CREATE UNIQUE INDEX "accommodation_external_reputation_experience_platform_uniq" ON "accommodation_external_reputation" USING btree ("experience_id","platform");--> statement-breakpoint
ALTER TABLE "accommodation_external_listings" ADD CONSTRAINT "accommodation_external_listings_exactly_one_listing" CHECK (num_nonnulls("accommodation_external_listings"."accommodation_id", "accommodation_external_listings"."venue_id", "accommodation_external_listings"."experience_id") = 1);--> statement-breakpoint
ALTER TABLE "accommodation_external_reputation" ADD CONSTRAINT "accommodation_external_reputation_exactly_one_listing" CHECK (num_nonnulls("accommodation_external_reputation"."accommodation_id", "accommodation_external_reputation"."venue_id", "accommodation_external_reputation"."experience_id") = 1);