ALTER TABLE "refund" ADD COLUMN "executed_at" timestamp with time zone;--> statement-breakpoint
-- HOS-2780 D-14 (hand-added): every refund executed before this column existed gets its
-- `created_at` as the execution instant, ONCE. That date is APPROXIMATE for a refund requested
-- and executed later (RF3, RF4 over a request, the remainder settlement); it is exact for one born
-- EXECUTED (RF4 with no prior request). It is the only stored
-- candidate that no later write moves, and the integration backfill (spec 7.11) needs a
-- reproducible `payment.refunded.executedAt`. EXECUTED is terminal, so the pair below holds
-- for every future write. It MUST run before the CHECK below, which requires `executed_at` on
-- every EXECUTED refund. The `set_updated_at` trigger (extras 002) moves those rows'
-- `updated_at` to the migration instant.
UPDATE "refund" SET "executed_at" = "created_at" WHERE "status" = 'EXECUTED' AND "executed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "refund" ADD CONSTRAINT "ck_refund_executed_at_pair" CHECK (("refund"."status" = 'EXECUTED') = ("refund"."executed_at" IS NOT NULL));
