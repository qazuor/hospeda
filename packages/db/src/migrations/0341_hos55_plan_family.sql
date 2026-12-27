-- HOS-55 (HOS-4006): `plan.family` (SINGLE, COMPLEX, HOTEL), only for ordinary accommodation plans.
-- The three existing ones are SINGLE; every other plan stays NULL. One UPDATE per slug with a single
-- equality is the only shape GUARD:G18 folds. The backfill travels here, not in a data migration,
-- because extras 080 makes the column immutable right after this migration.
ALTER TABLE "plan" ADD COLUMN "family" varchar(16);--> statement-breakpoint
UPDATE "plan" SET "family" = 'SINGLE' WHERE "slug" = 'owner-basico';--> statement-breakpoint
UPDATE "plan" SET "family" = 'SINGLE' WHERE "slug" = 'owner-pro';--> statement-breakpoint
UPDATE "plan" SET "family" = 'SINGLE' WHERE "slug" = 'owner-premium';
