-- HOS-3531: only lifecycle fields of agreement terms are mutable.
CREATE OR REPLACE FUNCTION enforce_agreement_version_immutability()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'agreement version terms cannot be deleted';
    END IF;
    IF TG_TABLE_NAME <> 'agreement_version' THEN
        RAISE EXCEPTION 'agreement version lines and items are immutable';
    END IF;
    IF (to_jsonb(NEW) - ARRAY['status','activated_at','closed_at','updated_at'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status','activated_at','closed_at','updated_at']) THEN
        RAISE EXCEPTION 'agreement version terms are immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_agreement_version_immutable
BEFORE UPDATE OR DELETE ON agreement_version
FOR EACH ROW EXECUTE FUNCTION enforce_agreement_version_immutability();

CREATE OR REPLACE TRIGGER trg_agreement_version_line_immutable
BEFORE UPDATE OR DELETE ON agreement_version_line
FOR EACH ROW EXECUTE FUNCTION enforce_agreement_version_immutability();

CREATE OR REPLACE TRIGGER trg_agreement_version_item_immutable
BEFORE UPDATE OR DELETE ON agreement_version_item
FOR EACH ROW EXECUTE FUNCTION enforce_agreement_version_immutability();
