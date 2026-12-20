-- Carril 2 (HOS-2640): triggers of r_experience_destination, applied after migration 0323.
-- Idempotent: functions are CREATE OR REPLACE, triggers are dropped and recreated.
--
-- experiences.destination_id stays the source of truth for the PRIMARY destination.
-- The first trigger mirrors it into the join table on every insert or change, so any
-- write path (service, seed, raw SQL) keeps the join table consistent. The second caps
-- an experience at 5 destinations (primary + up to 4 additional, owner decision 20/12).

CREATE OR REPLACE FUNCTION experience_destination_sync_primary() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.destination_id IS NOT DISTINCT FROM OLD.destination_id THEN
        RETURN NEW;
    END IF;
    -- The old base leaves the set (the experience moved). Free the primary slot first so the
    -- new one never counts against the cap or collides with the one-primary unique index.
    DELETE FROM r_experience_destination
        WHERE experience_id = NEW.id AND is_primary = true;
    -- If the new base was already an additional destination, promote it; else insert it.
    INSERT INTO r_experience_destination (experience_id, destination_id, is_primary)
        VALUES (NEW.id, NEW.destination_id, true)
        ON CONFLICT (experience_id, destination_id) DO UPDATE SET is_primary = true;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS experience_destination_sync_primary_trg ON experiences;
CREATE TRIGGER experience_destination_sync_primary_trg
    AFTER INSERT OR UPDATE OF destination_id ON experiences
    FOR EACH ROW EXECUTE FUNCTION experience_destination_sync_primary();

CREATE OR REPLACE FUNCTION experience_destination_enforce_cap() RETURNS trigger AS $$
DECLARE
    current_total integer;
BEGIN
    -- Serialize concurrent inserts for the same experience.
    PERFORM 1 FROM experiences WHERE id = NEW.experience_id FOR UPDATE;
    SELECT count(*) INTO current_total FROM r_experience_destination
        WHERE experience_id = NEW.experience_id AND destination_id <> NEW.destination_id;
    IF current_total >= 5 THEN
        RAISE EXCEPTION 'experience % cannot have more than 5 destinations', NEW.experience_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS experience_destination_enforce_cap_trg ON r_experience_destination;
CREATE TRIGGER experience_destination_enforce_cap_trg
    BEFORE INSERT ON r_experience_destination
    FOR EACH ROW EXECUTE FUNCTION experience_destination_enforce_cap();

-- Reconcile: rows written between migration 0323 and this file. Safe to re-run.
INSERT INTO r_experience_destination (experience_id, destination_id, is_primary)
    SELECT id, destination_id, true FROM experiences
    ON CONFLICT (experience_id, destination_id) DO UPDATE SET is_primary = true;
