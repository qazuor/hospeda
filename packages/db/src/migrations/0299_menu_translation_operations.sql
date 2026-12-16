CREATE TABLE "venue_menu_translation_operation" (
	"owner_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"rows" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venue_menu_translation_operation_owner_id_venue_id_operation_id_pk" PRIMARY KEY("owner_id","venue_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "counts_toward_quota" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_menu_translation_operation" ADD CONSTRAINT "venue_menu_translation_operation_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_menu_translate_owner_created_idx" ON "venue_menu_translation_operation" USING btree ("owner_id","created_at");