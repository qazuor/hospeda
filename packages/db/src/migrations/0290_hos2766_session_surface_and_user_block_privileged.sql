ALTER TYPE "public"."permission_enum" ADD VALUE 'user.block.privileged' BEFORE 'user.restore';--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "surface" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
CREATE INDEX "session_user_surface_created_idx" ON "session" USING btree ("user_id","surface","created_at");--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_surface_check" CHECK ("session"."surface" IN ('web', 'admin'));