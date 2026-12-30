ALTER TYPE "public"."direct_email_recipient_status_enum" ADD VALUE 'pending';--> statement-breakpoint
ALTER TYPE "public"."direct_email_recipient_status_enum" ADD VALUE 'sending';--> statement-breakpoint
ALTER TYPE "public"."direct_email_recipient_status_enum" ADD VALUE 'not_sent';--> statement-breakpoint
CREATE TABLE "direct_email_group_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	"outcome" varchar(20),
	CONSTRAINT "direct_email_group_attempt_outcome_ck" CHECK ("direct_email_group_attempt"."outcome" IN ('accepted', 'rejected', 'uncertain', 'rate_limited', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "segment_key" varchar(60);--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "group_status" varchar(20);--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "stop_reason" varchar(40);--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "audience_total" integer;--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "from_name" varchar(120);--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "locked_by" varchar(100);--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "direct_email_recipient" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "direct_email_recipient" ADD COLUMN "failure_kind" varchar(20);--> statement-breakpoint
ALTER TABLE "direct_email_group_attempt" ADD CONSTRAINT "direct_email_group_attempt_message_id_direct_email_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."direct_email_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "direct_email_group_attempt" ADD CONSTRAINT "direct_email_group_attempt_recipient_id_direct_email_recipient_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."direct_email_recipient"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "direct_email_group_attempt_at_idx" ON "direct_email_group_attempt" USING btree ("attempted_at");--> statement-breakpoint
CREATE INDEX "direct_email_group_attempt_message_at_idx" ON "direct_email_group_attempt" USING btree ("message_id","attempted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "direct_email_message_active_group_uidx" ON "direct_email_message" USING btree ((1)) WHERE "direct_email_message"."group_status" IN ('queued', 'sending');--> statement-breakpoint
CREATE UNIQUE INDEX "direct_email_recipient_message_email_uidx" ON "direct_email_recipient" USING btree ("message_id","email");--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD CONSTRAINT "direct_email_message_group_fields_ck" CHECK (("direct_email_message"."segment_key" IS NULL) = ("direct_email_message"."group_status" IS NULL) AND "direct_email_message"."group_status" IN ('queued', 'sending', 'done', 'stopped'));--> statement-breakpoint
ALTER TABLE "direct_email_recipient" ADD CONSTRAINT "direct_email_recipient_failure_kind_ck" CHECK ("direct_email_recipient"."failure_kind" IN ('rejected', 'uncertain'));