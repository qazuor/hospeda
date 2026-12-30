-- Response state is separate from immutable terms (HOS-4540).
CREATE OR REPLACE FUNCTION guard_agreement_response_state() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM agreement_version WHERE id = NEW.agreement_version_id AND change_kind = 'INITIAL') THEN
        RAISE EXCEPTION 'Response state requires an INITIAL version' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.agreement_version_id IS DISTINCT FROM NEW.agreement_version_id
            OR (OLD.ready_at IS NOT NULL AND OLD.ready_at IS DISTINCT FROM NEW.ready_at)
            OR (OLD.interested_at IS NOT NULL AND (OLD.interested_at IS DISTINCT FROM NEW.interested_at
                OR OLD.interest_actor_id IS DISTINCT FROM NEW.interest_actor_id)) THEN
            RAISE EXCEPTION 'Response identity, first readiness and interest are immutable' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS agreement_response_state_guard ON agreement_response_state;
CREATE TRIGGER agreement_response_state_guard BEFORE INSERT OR UPDATE ON agreement_response_state
    FOR EACH ROW EXECUTE FUNCTION guard_agreement_response_state();
