ALTER TYPE "public"."entity_interaction_kind_enum" ADD VALUE 'PROVIDER_CONTACT_CLICK';--> statement-breakpoint
CREATE TABLE "entity_favorite_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" "entity_type_enum" NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_key" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_favorite_activity_monthly_rollups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" "entity_type_enum" NOT NULL,
	"entity_id" uuid NOT NULL,
	"month" date NOT NULL,
	"distinct_accounts" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "entityFavoriteActivity_entity_occurredAt_idx" ON "entity_favorite_activity" USING btree ("entity_type","entity_id","occurred_at");--> statement-breakpoint
CREATE INDEX "entityFavoriteActivity_occurredAt_idx" ON "entity_favorite_activity" USING btree ("occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entityFavoriteActivityMonthlyRollups_key_uq" ON "entity_favorite_activity_monthly_rollups" USING btree ("entity_type","entity_id","month");