ALTER TABLE "subscription" ADD COLUMN "succeeded_at" timestamp with time zone;--> statement-breakpoint
-- HOS-2780 D-14 (hand-added): every succession closed before this column existed gets its
-- predecessor's `updated_at` as the close instant, ONCE. That date is APPROXIMATE: S18 sets
-- `updated_at` when it closes, but any later write to the predecessor moved it. It is the only
-- stored candidate, and the integration backfill (spec 7.11) needs a reproducible date for the
-- `subscription.plan_changed` natural key. It MUST run before the CHECK below, which requires
-- `succeeded_at` on every row that has a `succeeded_by_id`. The `set_updated_at` trigger (extras 002)
-- moves those rows' `updated_at` to the migration instant; `succeeded_at` takes the value before it.
UPDATE "subscription" SET "succeeded_at" = "updated_at" WHERE "succeeded_by_id" IS NOT NULL AND "succeeded_at" IS NULL;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_succeeded_pair" CHECK (("subscription"."succeeded_by_id" IS NULL) = ("subscription"."succeeded_at" IS NULL));
