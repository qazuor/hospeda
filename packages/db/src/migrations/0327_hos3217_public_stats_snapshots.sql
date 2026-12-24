CREATE TYPE "public"."public_stats_range_enum" AS ENUM('yesterday', 'last7d', 'last30d', 'thisMonth', 'lastMonth', 'last12m', 'thisYear');--> statement-breakpoint
CREATE TYPE "public"."public_stats_scope_enum" AS ENUM('all', 'accommodation', 'venue', 'experience');--> statement-breakpoint
CREATE TABLE "public_stats_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_date" date NOT NULL,
	"scope" "public_stats_scope_enum" NOT NULL,
	"range_key" "public_stats_range_enum" NOT NULL,
	"range_from" date NOT NULL,
	"range_to" date NOT NULL,
	"tracking_mode" varchar(16) NOT NULL,
	"tracking_mode_since" timestamp with time zone,
	"tracking_mode_history" jsonb NOT NULL,
	"metrics" jsonb NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "public_stats_snapshots_date_scope_range_uq" ON "public_stats_snapshots" USING btree ("snapshot_date","scope","range_key");--> statement-breakpoint
CREATE INDEX "public_stats_snapshots_range_scope_date_idx" ON "public_stats_snapshots" USING btree ("range_key","scope","snapshot_date" DESC NULLS LAST);