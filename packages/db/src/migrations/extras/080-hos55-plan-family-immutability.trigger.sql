-- ============================================================================
-- 080 — HOS-55 (HOS-4006, AC-19.4): `plan.family` is immutable
--
-- Carril 2 (extras): Drizzle cannot declare triggers. Idempotent — re-applied
-- on every `pnpm db:apply-extras` (CREATE OR REPLACE FUNCTION + DROP TRIGGER
-- IF EXISTS), same shape as 045.
--
-- `plan.family` says whether an accommodation plan is for a plain listing, a
-- complex or a hotel, and is accepted only when the plan is created. Every
-- UPDATE that changes it is rejected, including one that fills a NULL: the
-- backfill of the existing plans travels in the structural migration that adds
-- the column, which runs before the extras.
--
-- Rejections raise SQLSTATE P0001 with a message naming the column.
-- ============================================================================

CREATE OR REPLACE FUNCTION reject_plan_family_change()
  RETURNS TRIGGER AS $$
BEGIN
  IF NEW.family IS DISTINCT FROM OLD.family THEN
    RAISE EXCEPTION 'plan.family is immutable: retire the plan and create another instead'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_plan_family_immutable ON plan;
CREATE TRIGGER trg_plan_family_immutable
  BEFORE UPDATE ON plan
  FOR EACH ROW EXECUTE FUNCTION reject_plan_family_change();
