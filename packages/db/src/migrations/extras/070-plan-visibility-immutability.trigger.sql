-- HOS-3520: private plans retain an immutable PUBLIC origin. Idempotent extras.
CREATE OR REPLACE FUNCTION reject_plan_visibility_change()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.visibility IS DISTINCT FROM OLD.visibility THEN
      RAISE EXCEPTION '% visibility is immutable', TG_TABLE_NAME USING ERRCODE = 'P0001';
    END IF;
    IF TG_TABLE_NAME = 'plan' THEN
      IF NEW.origin_plan_id IS DISTINCT FROM OLD.origin_plan_id THEN
        RAISE EXCEPTION 'plan origin is immutable' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'plan' AND NEW.origin_plan_id IS NOT NULL THEN
    -- A self-reference is not visible to this BEFORE INSERT query yet.
    IF NEW.origin_plan_id = NEW.id
       OR EXISTS (SELECT 1 FROM plan WHERE id = NEW.origin_plan_id AND visibility <> 'PUBLIC') THEN
      RAISE EXCEPTION 'plan origin must be PUBLIC' USING ERRCODE = 'P0001';
    END IF;
    -- Fail closed for a forward reference in a multi-row INSERT: the later row
    -- could be PRIVATE. Keep the foreign-key SQLSTATE for a missing origin.
    IF NOT EXISTS (SELECT 1 FROM plan WHERE id = NEW.origin_plan_id AND visibility = 'PUBLIC') THEN
      RAISE EXCEPTION 'plan origin must reference an existing PUBLIC plan'
        USING ERRCODE = '23503', CONSTRAINT = 'fk_plan_origin';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_plan_visibility_immutable ON plan;
CREATE TRIGGER trg_plan_visibility_immutable BEFORE INSERT OR UPDATE ON plan
FOR EACH ROW EXECUTE FUNCTION reject_plan_visibility_change();

-- A separate function avoids referencing plan-only fields on plan_version records.
CREATE OR REPLACE FUNCTION reject_plan_version_visibility_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.visibility IS DISTINCT FROM OLD.visibility THEN
    RAISE EXCEPTION 'plan_version visibility is immutable' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_plan_version_visibility_immutable ON plan_version;
CREATE TRIGGER trg_plan_version_visibility_immutable BEFORE UPDATE ON plan_version
FOR EACH ROW EXECUTE FUNCTION reject_plan_version_visibility_change();

CREATE OR REPLACE FUNCTION reject_billing_option_on_private_version()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM plan_version WHERE id = NEW.plan_version_id AND visibility = 'PRIVATE') THEN
    RAISE EXCEPTION 'billing_option cannot reference a PRIVATE plan version' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_billing_option_public_version ON billing_option;
CREATE TRIGGER trg_billing_option_public_version BEFORE INSERT OR UPDATE OF plan_version_id ON billing_option
FOR EACH ROW EXECUTE FUNCTION reject_billing_option_on_private_version();
