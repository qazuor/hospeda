CREATE TABLE "private_plan_complement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"plan_visibility" varchar(16) DEFAULT 'PRIVATE' NOT NULL,
	"addon_version_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "uq_private_plan_complement_version_addon" UNIQUE("plan_version_id","addon_version_id"),
	CONSTRAINT "ck_private_plan_complement_private" CHECK ("private_plan_complement"."plan_visibility" = 'PRIVATE'),
	CONSTRAINT "ck_private_plan_complement_quantity" CHECK ("private_plan_complement"."quantity" >= 1)
);
--> statement-breakpoint
DROP INDEX "uq_plan_version_sellable_current_rank";--> statement-breakpoint
ALTER TABLE "plan_version" ADD COLUMN "visibility" varchar(16) DEFAULT 'PUBLIC' NOT NULL;--> statement-breakpoint
ALTER TABLE "plan" ADD COLUMN "visibility" varchar(16) DEFAULT 'PUBLIC' NOT NULL;--> statement-breakpoint
ALTER TABLE "plan" ADD COLUMN "origin_plan_id" uuid;--> statement-breakpoint
-- Referenced composite keys must exist before the foreign keys below.
ALTER TABLE "plan_version" ADD CONSTRAINT "uq_plan_version_id_visibility" UNIQUE("id","visibility");--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "uq_plan_id_visibility" UNIQUE("id","visibility");--> statement-breakpoint
ALTER TABLE "private_plan_complement" ADD CONSTRAINT "private_plan_complement_addon_version_id_addon_version_id_fk" FOREIGN KEY ("addon_version_id") REFERENCES "public"."addon_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_plan_complement" ADD CONSTRAINT "fk_private_plan_complement_visibility" FOREIGN KEY ("plan_version_id","plan_visibility") REFERENCES "public"."plan_version"("id","visibility") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_version" ADD CONSTRAINT "fk_plan_version_plan_visibility" FOREIGN KEY ("plan_id","visibility") REFERENCES "public"."plan"("id","visibility") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "fk_plan_origin" FOREIGN KEY ("origin_plan_id") REFERENCES "public"."plan"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_plan_version_sellable_current_rank" ON "plan_version" USING btree ("vertical","rank") WHERE "plan_version"."sellable" AND "plan_version"."current" AND "plan_version"."visibility" = 'PUBLIC';--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "ck_plan_visibility" CHECK ("plan"."visibility" IN ('PUBLIC', 'PRIVATE'));--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "ck_plan_private_has_no_role" CHECK ("plan"."visibility" = 'PUBLIC' OR "plan"."role" IS NULL);--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "ck_plan_private_origin" CHECK (("plan"."visibility" = 'PRIVATE') = ("plan"."origin_plan_id" IS NOT NULL));
