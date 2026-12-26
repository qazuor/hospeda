-- HOS-3520: complements are authored only with their new private version.
DROP TRIGGER IF EXISTS trg_private_plan_complement_immutable ON private_plan_complement;
CREATE TRIGGER trg_private_plan_complement_immutable
BEFORE UPDATE OR DELETE ON private_plan_complement
FOR EACH ROW EXECUTE FUNCTION reject_catalog_version_change();

DROP TRIGGER IF EXISTS trg_private_plan_complement_insert_same_xact ON private_plan_complement;
CREATE TRIGGER trg_private_plan_complement_insert_same_xact
BEFORE INSERT ON private_plan_complement
FOR EACH ROW EXECUTE FUNCTION reject_catalog_child_insert_into_published_version('plan_version', 'plan_version_id');

-- Complements have no `key` and take no part in the additive grant lane of extras 041,
-- whose shared function body must stay identical to its migration copy. No complement
-- is inserted while a grant signal is active. The trigger name sorts before
-- `..._insert_same_xact`, so this refusal fires first.
CREATE OR REPLACE FUNCTION reject_private_plan_complement_additive_grant()
  RETURNS TRIGGER AS $$
BEGIN
  IF coalesce(current_setting('hospeda.catalog_additive_grant', true), '') <> '' THEN
    RAISE EXCEPTION '% is immutable: no additive grant applies to private plan complements',
      TG_TABLE_NAME
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_private_plan_complement_insert_no_grant ON private_plan_complement;
CREATE TRIGGER trg_private_plan_complement_insert_no_grant
BEFORE INSERT ON private_plan_complement
FOR EACH ROW EXECUTE FUNCTION reject_private_plan_complement_additive_grant();
