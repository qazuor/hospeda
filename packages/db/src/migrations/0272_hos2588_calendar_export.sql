CREATE TABLE "accommodation_calendar_export" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"accommodation_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"token_digest" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accommodation_calendar_export" ADD CONSTRAINT "accommodation_calendar_export_accommodation_id_accommodations_id_fk" FOREIGN KEY ("accommodation_id") REFERENCES "public"."accommodations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accommodation_calendar_export" ADD CONSTRAINT "accommodation_calendar_export_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accommodationCalendarExport_accommodationId_uq" ON "accommodation_calendar_export" USING btree ("accommodation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accommodationCalendarExport_tokenDigest_uq" ON "accommodation_calendar_export" USING btree ("token_digest");--> statement-breakpoint
CREATE INDEX "accommodationCalendarExport_ownerId_idx" ON "accommodation_calendar_export" USING btree ("owner_id");