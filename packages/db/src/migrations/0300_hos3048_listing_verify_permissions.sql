-- HOS-3048: the per-vertical verify permissions (`venue.verify`, `experience.verify`). Grants: seed data-migration 0221.
ALTER TYPE "public"."permission_enum" ADD VALUE 'venue.verify' BEFORE 'experience.editOwn';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'experience.verify' BEFORE 'partner.create';