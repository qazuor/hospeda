CREATE TYPE "public"."venue_reservation_kind" AS ENUM('TABLE', 'VIP');--> statement-breakpoint
CREATE TYPE "public"."venue_reservation_status" AS ENUM('REQUESTED', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_VENUE', 'CHECKED_IN', 'NO_SHOW');--> statement-breakpoint
CREATE TABLE "venue_reservation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "venue_reservation_kind" NOT NULL,
	"reservation_date" date NOT NULL,
	"reservation_time" time NOT NULL,
	"party_size" smallint NOT NULL,
	"status" "venue_reservation_status" DEFAULT 'REQUESTED' NOT NULL,
	"contact_name" varchar(120),
	"contact_phone" varchar(30),
	"note" varchar(300),
	"short_code" varchar(8) NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_id" uuid,
	"decision_note" text,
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
CREATE TABLE "venue_reservation_setting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"total_capacity" integer NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_setting" ADD CONSTRAINT "venue_reservation_setting_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_setting" ADD CONSTRAINT "venue_reservation_setting_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_setting" ADD CONSTRAINT "venue_reservation_setting_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_setting" ADD CONSTRAINT "venue_reservation_setting_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_reservation_venue_date_status_idx" ON "venue_reservation" USING btree ("venue_id","reservation_date","status");--> statement-breakpoint
CREATE INDEX "venue_reservation_user_status_idx" ON "venue_reservation" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reservation_active_slot_uniq" ON "venue_reservation" USING btree ("user_id","venue_id","reservation_date","reservation_time") WHERE status IN ('REQUESTED', 'CONFIRMED', 'CHECKED_IN') AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "venue_reservation_expiry_idx" ON "venue_reservation" USING btree ("status","expires_at") WHERE status = 'REQUESTED';--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reservation_short_code_uniq" ON "venue_reservation" USING btree ("short_code");--> statement-breakpoint
CREATE INDEX "venue_reservation_retention_idx" ON "venue_reservation" USING btree ("reservation_date") WHERE anonymized_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reservation_setting_venue_id_uniq" ON "venue_reservation_setting" USING btree ("venue_id");