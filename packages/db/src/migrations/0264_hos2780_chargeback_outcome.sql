ALTER TABLE "reconciliation_mark" ADD COLUMN "chargeback_outcome" varchar(16);--> statement-breakpoint
-- HOS-2780 D-6 (hand-added): every CONTRACARGO mark lifted before this column existed is
-- read as UPHELD, the conservative reading (no commission is given back). It MUST run
-- before the CHECK below, which requires an outcome on every lifted CONTRACARGO mark.
UPDATE "reconciliation_mark" SET "chargeback_outcome" = 'UPHELD' WHERE "reason" = 'CONTRACARGO' AND "lifted_at" IS NOT NULL AND "chargeback_outcome" IS NULL;--> statement-breakpoint
ALTER TABLE "reconciliation_mark" ADD CONSTRAINT "ck_reconciliation_mark_chargeback_outcome_value" CHECK ("reconciliation_mark"."chargeback_outcome" IS NULL OR "reconciliation_mark"."chargeback_outcome" IN ('UPHELD', 'REVERSED'));--> statement-breakpoint
ALTER TABLE "reconciliation_mark" ADD CONSTRAINT "ck_reconciliation_mark_chargeback_outcome_reason" CHECK (("reconciliation_mark"."chargeback_outcome" IS NULL OR "reconciliation_mark"."reason" = 'CONTRACARGO') AND ("reconciliation_mark"."reason" <> 'CONTRACARGO' OR "reconciliation_mark"."lifted_at" IS NULL OR "reconciliation_mark"."chargeback_outcome" IS NOT NULL));
