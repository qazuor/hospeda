CREATE TYPE "public"."newsletter_schedule_frequency_enum" AS ENUM('daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."newsletter_schedule_run_status_enum" AS ENUM('claimed', 'generated', 'pending_review', 'sent', 'skipped_empty', 'skipped_manual', 'skipped_paused', 'missed', 'cancelled', 'expired', 'failed');--> statement-breakpoint
CREATE TYPE "public"."newsletter_schedule_send_mode_enum" AS ENUM('auto', 'approval', 'window');--> statement-breakpoint
CREATE TYPE "public"."newsletter_schedule_state_enum" AS ENUM('active', 'paused', 'ended');--> statement-breakpoint
CREATE TYPE "public"."newsletter_soft_cap_policy_enum" AS ENUM('respect', 'ignore');--> statement-breakpoint
ALTER TYPE "public"."permission_category_enum" ADD VALUE 'NEWSLETTER_SCHEDULE' BEFORE 'NEWSLETTER_SUBSCRIBER';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'newsletter.schedule.view' BEFORE 'newsletter.subscriber.view';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'newsletter.schedule.write' BEFORE 'newsletter.subscriber.view';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'newsletter.schedule.manage' BEFORE 'newsletter.subscriber.view';--> statement-breakpoint
CREATE TABLE "newsletter_schedule_bodies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"locale" varchar(2) NOT NULL,
	"subject" varchar(120) NOT NULL,
	"public_name" varchar(80) NOT NULL,
	"body_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "newsletter_schedule_run_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"block_key" varchar(64) NOT NULL,
	"entity_type" "entity_type_enum" NOT NULL,
	"entity_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"is_repeat" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "newsletter_schedule_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"slot_at" timestamp with time zone NOT NULL,
	"status" "newsletter_schedule_run_status_enum" NOT NULL,
	"status_reason" varchar(40),
	"is_late" boolean DEFAULT false NOT NULL,
	"claim_token" uuid NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"generated_at" timestamp with time zone,
	"review_deadline_at" timestamp with time zone,
	"reminder_sent_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"approved_by" uuid,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "newsletter_schedule_runs_owner_uniq" UNIQUE("schedule_id","id")
);
--> statement-breakpoint
CREATE TABLE "newsletter_schedule_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"send_mode" "newsletter_schedule_send_mode_enum" NOT NULL,
	"soft_cap_policy" "newsletter_soft_cap_policy_enum" DEFAULT 'respect' NOT NULL,
	"content_type" "newsletter_content_type_enum" NOT NULL,
	"enabled_locales" text[] NOT NULL,
	"catch_up_window_hours" smallint NOT NULL,
	"review_window_hours" smallint,
	"blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "newsletter_schedule_versions_owner_uniq" UNIQUE("schedule_id","id")
);
--> statement-breakpoint
CREATE TABLE "newsletter_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"state" "newsletter_schedule_state_enum" DEFAULT 'paused' NOT NULL,
	"frequency" "newsletter_schedule_frequency_enum" NOT NULL,
	"time_of_day_minutes" smallint NOT NULL,
	"weekday" smallint,
	"day_of_month" smallint,
	"current_version_id" uuid,
	"next_slot_at" timestamp with time zone,
	"next_action_at" timestamp with time zone,
	"skip_next_run" boolean DEFAULT false NOT NULL,
	"skip_until" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"max_editions" integer,
	"editions_sent" integer DEFAULT 0 NOT NULL,
	"activated_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_reason" varchar(32),
	"duplicated_from_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "newsletter_campaigns" ADD COLUMN "schedule_id" uuid;--> statement-breakpoint
ALTER TABLE "newsletter_campaigns" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "newsletter_campaigns" ADD COLUMN "enqueued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_bodies" ADD CONSTRAINT "newsletter_schedule_bodies_version_id_newsletter_schedule_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."newsletter_schedule_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_run_items" ADD CONSTRAINT "newsletter_schedule_run_items_run_id_newsletter_schedule_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."newsletter_schedule_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_runs" ADD CONSTRAINT "newsletter_schedule_runs_schedule_id_newsletter_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."newsletter_schedules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_runs" ADD CONSTRAINT "newsletter_schedule_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_runs" ADD CONSTRAINT "newsletter_schedule_runs_version_owner_fk" FOREIGN KEY ("schedule_id","version_id") REFERENCES "public"."newsletter_schedule_versions"("schedule_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_versions" ADD CONSTRAINT "newsletter_schedule_versions_schedule_id_newsletter_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."newsletter_schedules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_versions" ADD CONSTRAINT "newsletter_schedule_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedules" ADD CONSTRAINT "newsletter_schedules_duplicated_from_id_newsletter_schedules_id_fk" FOREIGN KEY ("duplicated_from_id") REFERENCES "public"."newsletter_schedules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedules" ADD CONSTRAINT "newsletter_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedules" ADD CONSTRAINT "newsletter_schedules_current_version_owner_fk" FOREIGN KEY ("id","current_version_id") REFERENCES "public"."newsletter_schedule_versions"("schedule_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "newsletter_schedule_bodies_locale_uniq" ON "newsletter_schedule_bodies" USING btree ("version_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "newsletter_schedule_run_items_entity_uniq" ON "newsletter_schedule_run_items" USING btree ("run_id","block_key","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "newsletter_schedule_runs_slot_uniq" ON "newsletter_schedule_runs" USING btree ("schedule_id","slot_at");--> statement-breakpoint
CREATE INDEX "newsletter_schedule_runs_status_slot_idx" ON "newsletter_schedule_runs" USING btree ("status","slot_at");--> statement-breakpoint
CREATE INDEX "newsletter_schedule_runs_schedule_status_slot_idx" ON "newsletter_schedule_runs" USING btree ("schedule_id","status","slot_at");--> statement-breakpoint
CREATE UNIQUE INDEX "newsletter_schedule_versions_number_uniq" ON "newsletter_schedule_versions" USING btree ("schedule_id","version_number");--> statement-breakpoint
CREATE INDEX "newsletter_schedules_state_next_action_idx" ON "newsletter_schedules" USING btree ("state","next_action_at");--> statement-breakpoint
CREATE INDEX "newsletter_schedules_created_by_idx" ON "newsletter_schedules" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_schedule_id_newsletter_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."newsletter_schedules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_run_owner_fk" FOREIGN KEY ("schedule_id","run_id") REFERENCES "public"."newsletter_schedule_runs"("schedule_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "newsletter_deliveries_subscriber_status_created_idx" ON "newsletter_campaign_deliveries" USING btree ("subscriber_id","status","created_at");--> statement-breakpoint
CREATE INDEX "newsletter_campaigns_schedule_idx" ON "newsletter_campaigns" USING btree ("schedule_id");