ALTER TYPE "public"."newsletter_source_enum" ADD VALUE 'signup_default';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "newsletter_signup_consent" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "newsletter_profile_refused" boolean DEFAULT false NOT NULL;