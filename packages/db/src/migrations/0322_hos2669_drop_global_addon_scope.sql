-- HOS-2669: the `GLOBAL` add-on scope behaved exactly like `USER` and is gone. A version still
-- on it (none in staging or production at the time of writing) is carried to `USER` first, so
-- the narrower CHECK cannot fail the migration.
UPDATE "addon_version" SET "scope_type" = 'USER' WHERE "scope_type" = 'GLOBAL';--> statement-breakpoint
ALTER TABLE "addon_version" DROP CONSTRAINT "ck_addon_version_scope_type";--> statement-breakpoint
ALTER TABLE "addon_version" ADD CONSTRAINT "ck_addon_version_scope_type" CHECK ("addon_version"."scope_type" IN ('LISTING', 'VERTICAL_SUBSCRIPTION', 'USER'));
