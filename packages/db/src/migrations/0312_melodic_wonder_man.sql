CREATE TYPE "public"."experience_departure_status" AS ENUM('SCHEDULED', 'FULL', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "experience_departures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experience_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"capacity" integer,
	"status" "experience_departure_status" DEFAULT 'SCHEDULED' NOT NULL,
	"notes" varchar(300),
	"admin_info" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_by_id" uuid
);
--> statement-breakpoint
ALTER TABLE "experience_departures" ADD CONSTRAINT "experience_departures_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departures" ADD CONSTRAINT "experience_departures_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departures" ADD CONSTRAINT "experience_departures_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departures" ADD CONSTRAINT "experience_departures_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experience_departures_experience_starts_idx" ON "experience_departures" USING btree ("experience_id","starts_at");
--> statement-breakpoint
-- Rows from pnpm gen:catalog-sql --load=catalog_key (HOS-1040 delta).
INSERT INTO "catalog_key" ("key", "kind", "scope", "aggregation_strategy", "enforcement_strategy", "key_class", "counting_window") VALUES
	('manage_experience_departures', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('max_experience_departures', 'limit', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', 'calendar_month');
