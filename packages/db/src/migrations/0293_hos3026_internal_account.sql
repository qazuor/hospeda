ALTER TABLE "users" ADD COLUMN "is_internal_account" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "internal_account_marked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "internal_account_marked_by_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_internal_account_marked_by_id_users_id_fk" FOREIGN KEY ("internal_account_marked_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;