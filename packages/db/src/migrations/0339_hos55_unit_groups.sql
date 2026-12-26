-- HOS-55 (HOS-4012): family of a listing, unit groups, units and their own amenities. Additive:
-- every existing listing takes the default 'SINGLE' with a NULL noun, and no group or unit is
-- created. The unique name index of the units is an expression index: extras 081.
CREATE TABLE "accommodation_unit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"accommodation_id" uuid NOT NULL,
	"unit_group_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"status" varchar(12) DEFAULT 'DRAFT' NOT NULL,
	"out_of_service" boolean DEFAULT false NOT NULL,
	"first_published_at" timestamp with time zone,
	"stored_at" timestamp with time zone,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid,
	CONSTRAINT "accommodationUnit_id_accommodationId_uq" UNIQUE("id","accommodation_id"),
	CONSTRAINT "accommodation_unit_status_valid" CHECK ("accommodation_unit"."status" IN ('DRAFT', 'PUBLISHED', 'STORED')),
	CONSTRAINT "accommodation_unit_stored_at_iff_stored" CHECK (("accommodation_unit"."status" = 'STORED') = ("accommodation_unit"."stored_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "accommodation_unit_group" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"accommodation_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"name_i18n" jsonb,
	"description" varchar(1000),
	"description_i18n" jsonb,
	"sale_mode" varchar(8) DEFAULT 'UNIT' NOT NULL,
	"price_minor" integer,
	"currency" varchar(3) DEFAULT 'ARS' NOT NULL,
	"capacity" smallint,
	"bedrooms" smallint,
	"bathrooms" smallint,
	"bathroom_kind" varchar(8) DEFAULT 'PRIVATE' NOT NULL,
	"beds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"area_m2" smallint,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid,
	CONSTRAINT "accommodationUnitGroup_id_accommodationId_uq" UNIQUE("id","accommodation_id"),
	CONSTRAINT "accommodation_unit_group_sale_mode_valid" CHECK ("accommodation_unit_group"."sale_mode" IN ('UNIT', 'BED')),
	CONSTRAINT "accommodation_unit_group_currency_valid" CHECK ("accommodation_unit_group"."currency" IN ('ARS', 'USD', 'BRL')),
	CONSTRAINT "accommodation_unit_group_price_valid" CHECK ("accommodation_unit_group"."price_minor" > 0),
	CONSTRAINT "accommodation_unit_group_capacity_valid" CHECK ("accommodation_unit_group"."capacity" BETWEEN 1 AND 100),
	CONSTRAINT "accommodation_unit_group_bedrooms_valid" CHECK ("accommodation_unit_group"."bedrooms" BETWEEN 0 AND 50),
	CONSTRAINT "accommodation_unit_group_bathrooms_valid" CHECK ("accommodation_unit_group"."bathrooms" BETWEEN 0 AND 50),
	CONSTRAINT "accommodation_unit_group_bathroom_kind_valid" CHECK ("accommodation_unit_group"."bathroom_kind" IN ('PRIVATE', 'SHARED')),
	CONSTRAINT "accommodation_unit_group_shared_bathroom_zero" CHECK ("accommodation_unit_group"."bathroom_kind" <> 'SHARED' OR "accommodation_unit_group"."bathrooms" IS NOT DISTINCT FROM 0),
	CONSTRAINT "accommodation_unit_group_area_valid" CHECK ("accommodation_unit_group"."area_m2" > 0)
);
--> statement-breakpoint
CREATE TABLE "r_accommodation_unit_group_amenity" (
	"unit_group_id" uuid NOT NULL,
	"amenity_id" uuid NOT NULL,
	CONSTRAINT "r_accommodation_unit_group_amenity_unit_group_id_amenity_id_pk" PRIMARY KEY("unit_group_id","amenity_id")
);
--> statement-breakpoint
ALTER TABLE "accommodations" ADD COLUMN "family" varchar(16) DEFAULT 'SINGLE' NOT NULL;--> statement-breakpoint
ALTER TABLE "accommodations" ADD COLUMN "unit_noun" varchar(16);--> statement-breakpoint
ALTER TABLE "accommodations" ADD COLUMN "planned_unit_count" smallint;--> statement-breakpoint
ALTER TABLE "accommodation_unit" ADD CONSTRAINT "accommodation_unit_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit" ADD CONSTRAINT "accommodation_unit_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit" ADD CONSTRAINT "accommodation_unit_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit" ADD CONSTRAINT "accommodationUnit_unitGroupId_accommodationId_fk" FOREIGN KEY ("unit_group_id","accommodation_id") REFERENCES "public"."accommodation_unit_group"("id","accommodation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit_group" ADD CONSTRAINT "accommodation_unit_group_accommodation_id_accommodations_id_fk" FOREIGN KEY ("accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit_group" ADD CONSTRAINT "accommodation_unit_group_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit_group" ADD CONSTRAINT "accommodation_unit_group_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_unit_group" ADD CONSTRAINT "accommodation_unit_group_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r_accommodation_unit_group_amenity" ADD CONSTRAINT "rAccommodationUnitGroupAmenity_unitGroupId_fk" FOREIGN KEY ("unit_group_id") REFERENCES "public"."accommodation_unit_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r_accommodation_unit_group_amenity" ADD CONSTRAINT "rAccommodationUnitGroupAmenity_amenityId_fk" FOREIGN KEY ("amenity_id") REFERENCES "public"."amenities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accommodationUnit_unitGroupId_operational_idx" ON "accommodation_unit" USING btree ("unit_group_id") WHERE "accommodation_unit"."deleted_at" IS NULL AND "accommodation_unit"."status" = 'PUBLISHED' AND "accommodation_unit"."out_of_service" = false;--> statement-breakpoint
CREATE INDEX "accommodationUnit_accommodationId_status_idx" ON "accommodation_unit" USING btree ("accommodation_id","status") WHERE "accommodation_unit"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "accommodationUnitGroup_accommodationId_sortOrder_idx" ON "accommodation_unit_group" USING btree ("accommodation_id","sort_order") WHERE "accommodation_unit_group"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "rAccommodationUnitGroupAmenity_amenityId_unitGroupId_idx" ON "r_accommodation_unit_group_amenity" USING btree ("amenity_id","unit_group_id");--> statement-breakpoint
CREATE INDEX "accommodations_family_idx" ON "accommodations" USING btree ("family") WHERE "accommodations"."deleted_at" IS NULL AND "accommodations"."family" <> 'SINGLE';--> statement-breakpoint
ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_family_valid" CHECK ("accommodations"."family" IN ('SINGLE', 'COMPLEX', 'HOTEL'));--> statement-breakpoint
ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_unit_noun_valid" CHECK ("accommodations"."unit_noun" IN ('CABIN', 'APARTMENT', 'BUNGALOW', 'HOUSE', 'ROOM'));--> statement-breakpoint
ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_unit_noun_iff_multi" CHECK (("accommodations"."family" = 'SINGLE') = ("accommodations"."unit_noun" IS NULL));--> statement-breakpoint
ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_planned_unit_count_valid" CHECK ("accommodations"."planned_unit_count" BETWEEN 1 AND 300);