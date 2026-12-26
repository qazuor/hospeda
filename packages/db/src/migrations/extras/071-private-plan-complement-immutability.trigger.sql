-- HOS-3520: complements are authored only with their new private version.
DROP TRIGGER IF EXISTS trg_private_plan_complement_immutable ON private_plan_complement;
CREATE TRIGGER trg_private_plan_complement_immutable
BEFORE UPDATE OR DELETE ON private_plan_complement
FOR EACH ROW EXECUTE FUNCTION reject_catalog_version_change();

DROP TRIGGER IF EXISTS trg_private_plan_complement_insert_same_xact ON private_plan_complement;
CREATE TRIGGER trg_private_plan_complement_insert_same_xact
BEFORE INSERT ON private_plan_complement
FOR EACH ROW EXECUTE FUNCTION reject_catalog_child_insert_into_published_version('plan_version', 'plan_version_id');
