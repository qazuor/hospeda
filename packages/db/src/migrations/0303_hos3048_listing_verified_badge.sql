-- HOS-3048: the admin-set verification badge for venues and experiences, mirroring accommodations (SPEC-291).
ALTER TABLE "experiences" ADD COLUMN "is_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experiences" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "experiences" ADD COLUMN "verified_by_id" uuid;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "is_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "verified_by_id" uuid;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_verified_by_id_users_id_fk" FOREIGN KEY ("verified_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_verified_by_id_users_id_fk" FOREIGN KEY ("verified_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experiences_isVerified_idx" ON "experiences" USING btree ("is_verified");--> statement-breakpoint
CREATE INDEX "venues_isVerified_idx" ON "venues" USING btree ("is_verified");