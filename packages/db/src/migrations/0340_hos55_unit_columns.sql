CREATE TABLE "accommodation_common_area" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"accommodation_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"name" varchar(80) NOT NULL,
	"name_i18n" jsonb,
	"description" varchar(500),
	"description_i18n" jsonb,
	"schedule" varchar(120),
	"is_paid_extra" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid,
	CONSTRAINT "accommodationCommonArea_id_accommodationId_uq" UNIQUE("id","accommodation_id"),
	CONSTRAINT "accommodation_common_area_kind_valid" CHECK ("accommodation_common_area"."kind" IN ('POOL', 'BARBECUE', 'GARDEN', 'PLAYGROUND', 'KITCHEN', 'DINING_ROOM', 'LIVING_ROOM', 'BATHROOM', 'LAUNDRY', 'PARKING', 'GYM', 'SPA', 'GAMES_ROOM', 'COWORKING', 'BEACH', 'OTHER'))
);
--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD COLUMN "unit_group_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD COLUMN "common_area_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_export" ADD COLUMN "unit_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_export" ADD COLUMN "uid_scope" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD COLUMN "unit_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD COLUMN "feed_digest" varchar(64);--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD COLUMN "provider_account_digest" varchar(64);--> statement-breakpoint
ALTER TABLE "accommodation_occupancy" ADD COLUMN "unit_id" uuid;--> statement-breakpoint
ALTER TABLE "accommodation_common_area" ADD CONSTRAINT "accommodation_common_area_accommodation_id_accommodations_id_fk" FOREIGN KEY ("accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_common_area" ADD CONSTRAINT "accommodation_common_area_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_common_area" ADD CONSTRAINT "accommodation_common_area_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_common_area" ADD CONSTRAINT "accommodation_common_area_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accommodationCommonArea_accommodationId_sortOrder_idx" ON "accommodation_common_area" USING btree ("accommodation_id","sort_order") WHERE "accommodation_common_area"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD CONSTRAINT "accommodationMedia_unitGroupId_accommodationId_fk" FOREIGN KEY ("unit_group_id","accommodation_id") REFERENCES "public"."accommodation_unit_group"("id","accommodation_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD CONSTRAINT "accommodationMedia_commonAreaId_accommodationId_fk" FOREIGN KEY ("common_area_id","accommodation_id") REFERENCES "public"."accommodation_common_area"("id","accommodation_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_export" ADD CONSTRAINT "accommodationCalendarExport_unitId_accommodationId_fk" FOREIGN KEY ("unit_id","accommodation_id") REFERENCES "public"."accommodation_unit"("id","accommodation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_occupancy" ADD CONSTRAINT "accommodationOccupancy_unitId_accommodationId_fk" FOREIGN KEY ("unit_id","accommodation_id") REFERENCES "public"."accommodation_unit"("id","accommodation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accommodationCalendarSync_accommodationId_feedDigest_uq" ON "accommodation_calendar_sync" USING btree ("accommodation_id","feed_digest") WHERE "accommodation_calendar_sync"."unit_id" IS NOT NULL AND "accommodation_calendar_sync"."is_active" AND "accommodation_calendar_sync"."feed_digest" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_export" ADD CONSTRAINT "accommodationCalendarExport_accommodationId_unitId_uq" UNIQUE NULLS NOT DISTINCT("accommodation_id","unit_id");--> statement-breakpoint
ALTER TABLE "accommodation_calendar_sync" ADD CONSTRAINT "accommodationCalendarSync_accommodationId_unitId_provider_uq" UNIQUE NULLS NOT DISTINCT("accommodation_id","unit_id","provider");--> statement-breakpoint
ALTER TABLE "accommodation_occupancy" ADD CONSTRAINT "accommodationOccupancy_accommodationId_unitId_date_source_uq" UNIQUE NULLS NOT DISTINCT("accommodation_id","unit_id","date","source");--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD CONSTRAINT "accommodation_media_single_owner" CHECK (num_nonnulls("accommodation_media"."unit_group_id", "accommodation_media"."common_area_id") <= 1);--> statement-breakpoint
ALTER TABLE "accommodation_media" ADD CONSTRAINT "accommodation_media_group_not_cover" CHECK (NOT ("accommodation_media"."is_featured" AND "accommodation_media"."unit_group_id" IS NOT NULL));