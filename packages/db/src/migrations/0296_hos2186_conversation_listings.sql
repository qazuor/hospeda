ALTER TABLE "conversations" ALTER COLUMN "accommodation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "venue_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "experience_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_venue_id_idx" ON "conversations" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "conversations_experience_id_idx" ON "conversations" USING btree ("experience_id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_exactly_one_listing" CHECK (num_nonnulls("conversations"."accommodation_id", "conversations"."venue_id", "conversations"."experience_id") = 1);