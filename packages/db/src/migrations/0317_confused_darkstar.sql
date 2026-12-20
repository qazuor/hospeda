CREATE TYPE "public"."venue_guest_entry_status" AS ENUM('CONFIRMED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_VENUE', 'CHECKED_IN', 'NO_SHOW');--> statement-breakpoint
CREATE TABLE "venue_event_guest_list" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"capacity" integer NOT NULL,
	"closes_before_start_minutes" integer DEFAULT 0 NOT NULL,
	"max_companions" smallint DEFAULT 3 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
CREATE TABLE "venue_guest_list_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guest_list_id" uuid NOT NULL,
	"occurrence_date" date NOT NULL,
	"user_id" uuid NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"party_size" smallint NOT NULL,
	"status" "venue_guest_entry_status" DEFAULT 'CONFIRMED' NOT NULL,
	"short_code" varchar(8) NOT NULL,
	"checked_in_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"anonymized_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
ALTER TABLE "venue_event_guest_list" ADD CONSTRAINT "venue_event_guest_list_event_id_venue_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."venue_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_guest_list" ADD CONSTRAINT "venue_event_guest_list_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_guest_list" ADD CONSTRAINT "venue_event_guest_list_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_guest_list" ADD CONSTRAINT "venue_event_guest_list_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_guest_list_entry" ADD CONSTRAINT "venue_guest_list_entry_guest_list_id_venue_event_guest_list_id_fk" FOREIGN KEY ("guest_list_id") REFERENCES "public"."venue_event_guest_list"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_guest_list_entry" ADD CONSTRAINT "venue_guest_list_entry_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_guest_list_entry" ADD CONSTRAINT "venue_guest_list_entry_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_guest_list_entry" ADD CONSTRAINT "venue_guest_list_entry_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_guest_list_entry" ADD CONSTRAINT "venue_guest_list_entry_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venueEventGuestList_eventId_uniq" ON "venue_event_guest_list" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "venueGuestListEntry_list_date_status_idx" ON "venue_guest_list_entry" USING btree ("guest_list_id","occurrence_date","status");--> statement-breakpoint
CREATE INDEX "venueGuestListEntry_userId_status_idx" ON "venue_guest_list_entry" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "venueGuestListEntry_retention_idx" ON "venue_guest_list_entry" USING btree ("occurrence_date") WHERE anonymized_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "venueGuestListEntry_active_uniq" ON "venue_guest_list_entry" USING btree ("guest_list_id","occurrence_date","user_id") WHERE status IN ('CONFIRMED', 'CHECKED_IN') AND deleted_at IS NULL;