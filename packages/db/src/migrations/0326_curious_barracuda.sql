CREATE TABLE "listing_preview_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" varchar(32) NOT NULL,
	"entity_id" uuid NOT NULL,
	"token_digest" text NOT NULL,
	"issued_by_id" uuid,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "listing_preview_link_entity_type_check" CHECK ("listing_preview_link"."entity_type" IN ('accommodation', 'venue', 'experience'))
);
--> statement-breakpoint
ALTER TABLE "listing_preview_link" ADD CONSTRAINT "listing_preview_link_issued_by_id_users_id_fk" FOREIGN KEY ("issued_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_preview_link_entity_uidx" ON "listing_preview_link" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "listing_preview_link_token_digest_uidx" ON "listing_preview_link" USING btree ("token_digest");