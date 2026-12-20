CREATE TYPE "public"."venue_reservation_member_status" AS ENUM('CONFIRMED', 'LEFT', 'CANCELLED_BY_VENUE', 'CANCELLED_BY_ORGANIZER');--> statement-breakpoint
CREATE TABLE "venue_birthday_benefit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"title_i18n" jsonb NOT NULL,
	"description_i18n" jsonb NOT NULL,
	"min_party_size" smallint,
	"requires_id" boolean DEFAULT false NOT NULL,
	"valid_weekdays" smallint[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
CREATE TABLE "venue_reservation_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"display_name" varchar(120),
	"status" "venue_reservation_member_status" DEFAULT 'CONFIRMED' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"anonymized_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD COLUMN "group_name" varchar(80);--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD COLUMN "group_invite_token" varchar(32);--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD COLUMN "group_invite_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD COLUMN "is_birthday" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD COLUMN "birthday_benefit_id" uuid;--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD COLUMN "birthday_benefit_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "venue_reservation_setting" ADD COLUMN "allows_groups" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_birthday_benefit" ADD CONSTRAINT "venue_birthday_benefit_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_birthday_benefit" ADD CONSTRAINT "venue_birthday_benefit_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_birthday_benefit" ADD CONSTRAINT "venue_birthday_benefit_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_birthday_benefit" ADD CONSTRAINT "venue_birthday_benefit_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_member" ADD CONSTRAINT "venue_reservation_member_reservation_id_venue_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."venue_reservation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_member" ADD CONSTRAINT "venue_reservation_member_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_member" ADD CONSTRAINT "venue_reservation_member_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_member" ADD CONSTRAINT "venue_reservation_member_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reservation_member" ADD CONSTRAINT "venue_reservation_member_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venue_birthday_benefit_venue_id_uniq" ON "venue_birthday_benefit" USING btree ("venue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reservation_member_active_uniq" ON "venue_reservation_member" USING btree ("reservation_id","user_id") WHERE status = 'CONFIRMED' AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "venue_reservation_member_reservation_status_idx" ON "venue_reservation_member" USING btree ("reservation_id","status");--> statement-breakpoint
CREATE INDEX "venue_reservation_member_user_status_idx" ON "venue_reservation_member" USING btree ("user_id","status");--> statement-breakpoint
ALTER TABLE "venue_reservation" ADD CONSTRAINT "venue_reservation_birthday_benefit_id_venue_birthday_benefit_id_fk" FOREIGN KEY ("birthday_benefit_id") REFERENCES "public"."venue_birthday_benefit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reservation_group_invite_token_uniq" ON "venue_reservation" USING btree ("group_invite_token") WHERE group_invite_token IS NOT NULL;