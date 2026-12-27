CREATE TYPE "public"."experience_reservation_status" AS ENUM('REQUESTED', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_OWNER');--> statement-breakpoint
CREATE TABLE "experience_departure_reservation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"departure_id" uuid NOT NULL,
	"experience_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"party_size" smallint NOT NULL,
	"status" "experience_reservation_status" DEFAULT 'REQUESTED' NOT NULL,
	"contact_name" varchar(120),
	"contact_phone" varchar(30),
	"note" varchar(300),
	"short_code" varchar(8) NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_id" uuid,
	"decision_note" text,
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
ALTER TABLE "experience_departures" ADD COLUMN "manually_full" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experiences" ADD COLUMN "accepts_reservations" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_departure_id_experience_departures_id_fk" FOREIGN KEY ("departure_id") REFERENCES "public"."experience_departures"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_departure_reservation" ADD CONSTRAINT "experience_departure_reservation_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experience_reservation_departure_status_idx" ON "experience_departure_reservation" USING btree ("departure_id","status");--> statement-breakpoint
CREATE INDEX "experience_reservation_experience_status_idx" ON "experience_departure_reservation" USING btree ("experience_id","status");--> statement-breakpoint
CREATE INDEX "experience_reservation_user_status_idx" ON "experience_departure_reservation" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "experience_reservation_live_uniq" ON "experience_departure_reservation" USING btree ("user_id","departure_id") WHERE status IN ('REQUESTED', 'CONFIRMED') AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "experience_reservation_short_code_uniq" ON "experience_departure_reservation" USING btree ("short_code");--> statement-breakpoint
CREATE INDEX "experience_reservation_expiry_idx" ON "experience_departure_reservation" USING btree ("status","expires_at") WHERE status = 'REQUESTED';--> statement-breakpoint
CREATE INDEX "experience_reservation_retention_idx" ON "experience_departure_reservation" USING btree ("departure_id") WHERE anonymized_at IS NULL;--> statement-breakpoint
-- HOS-1040: departures the owner had marked full keep that mark.
UPDATE "experience_departures" SET "manually_full" = true WHERE "status" = 'FULL';
