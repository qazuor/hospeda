CREATE TABLE "experience_guide" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"photo_url" text,
	"photo_public_id" text,
	"languages" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_by_id" uuid
);
--> statement-breakpoint
ALTER TABLE "experience_departures" ADD COLUMN "guide_id" uuid;--> statement-breakpoint
ALTER TABLE "experience_guide" ADD CONSTRAINT "experience_guide_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_guide" ADD CONSTRAINT "experience_guide_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_guide" ADD CONSTRAINT "experience_guide_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_guide" ADD CONSTRAINT "experience_guide_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experience_guide_owner_idx" ON "experience_guide" USING btree ("owner_id") WHERE deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE "experience_departures" ADD CONSTRAINT "experience_departures_guide_id_experience_guide_id_fk" FOREIGN KEY ("guide_id") REFERENCES "public"."experience_guide"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experience_departures_guide_idx" ON "experience_departures" USING btree ("guide_id");