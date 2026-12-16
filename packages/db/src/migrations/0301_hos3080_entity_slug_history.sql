CREATE TYPE "public"."slug_redirect_entity_type_enum" AS ENUM('accommodation', 'destination', 'event', 'post', 'venue', 'experience');--> statement-breakpoint
CREATE TABLE "entity_slug_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" "slug_redirect_entity_type_enum" NOT NULL,
	"entity_id" uuid NOT NULL,
	"old_slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "entitySlugHistory_type_old_slug_uniq" ON "entity_slug_history" USING btree ("entity_type","old_slug");--> statement-breakpoint
CREATE INDEX "entitySlugHistory_entity_idx" ON "entity_slug_history" USING btree ("entity_type","entity_id");