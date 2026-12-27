CREATE TABLE "accommodation_conversion_source" (
	"conversion_id" uuid NOT NULL,
	"accommodation_id" uuid NOT NULL,
	"is_open" boolean NOT NULL,
	CONSTRAINT "accommodation_conversion_source_conversion_id_accommodation_id_pk" PRIMARY KEY("conversion_id","accommodation_id")
);
--> statement-breakpoint
CREATE TABLE "accommodation_conversion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(8) NOT NULL,
	"status" varchar(12) DEFAULT 'REQUESTED' NOT NULL,
	"owner_id" uuid NOT NULL,
	"target_accommodation_id" uuid NOT NULL,
	"target_family" varchar(8) NOT NULL,
	"note" varchar(500),
	"plan" jsonb,
	"plan_hash" varchar(64),
	"accepted_at" timestamp with time zone,
	"accepted_by_id" uuid,
	"applied_at" timestamp with time zone,
	"applied_by_id" uuid,
	"snapshot" jsonb,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	CONSTRAINT "accommodation_conversion_kind_valid" CHECK ("accommodation_conversion"."kind" IN ('CONVERT', 'MERGE')),
	CONSTRAINT "accommodation_conversion_status_valid" CHECK ("accommodation_conversion"."status" IN ('REQUESTED', 'PREPARED', 'SENT', 'ACCEPTED', 'APPLIED', 'DECLINED', 'CANCELLED')),
	CONSTRAINT "accommodation_conversion_target_family_valid" CHECK ("accommodation_conversion"."target_family" IN ('COMPLEX', 'HOTEL'))
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "requested_units" jsonb;--> statement-breakpoint
ALTER TABLE "entity_interactions" ADD COLUMN "unit_group_id" uuid;--> statement-breakpoint
ALTER TABLE "entity_interaction_monthly_rollups" ADD COLUMN "unit_group_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_conversion_source" ADD CONSTRAINT "accommodationConversionSource_conversionId_fk" FOREIGN KEY ("conversion_id") REFERENCES "public"."accommodation_conversion"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion_source" ADD CONSTRAINT "accommodationConversionSource_accommodationId_fk" FOREIGN KEY ("accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion" ADD CONSTRAINT "accommodation_conversion_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion" ADD CONSTRAINT "accommodation_conversion_accepted_by_id_users_id_fk" FOREIGN KEY ("accepted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion" ADD CONSTRAINT "accommodation_conversion_applied_by_id_users_id_fk" FOREIGN KEY ("applied_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion" ADD CONSTRAINT "accommodation_conversion_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion" ADD CONSTRAINT "accommodation_conversion_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_conversion" ADD CONSTRAINT "accommodationConversion_targetAccommodationId_fk" FOREIGN KEY ("target_accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accommodationConversionSource_accommodationId_open_uq" ON "accommodation_conversion_source" USING btree ("accommodation_id") WHERE "accommodation_conversion_source"."is_open";--> statement-breakpoint
CREATE UNIQUE INDEX "accommodationConversion_targetAccommodationId_open_uq" ON "accommodation_conversion" USING btree ("target_accommodation_id") WHERE "accommodation_conversion"."status" IN ('REQUESTED', 'PREPARED', 'SENT', 'ACCEPTED');--> statement-breakpoint
CREATE INDEX "accommodationConversion_ownerId_idx" ON "accommodation_conversion" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "entityInteractionMonthlyRollups_unitGroup_key_uq" ON "entity_interaction_monthly_rollups" USING btree ("entity_type","entity_id","kind",coalesce("event_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("unit_group_id", '00000000-0000-0000-0000-000000000000'::uuid),"month");