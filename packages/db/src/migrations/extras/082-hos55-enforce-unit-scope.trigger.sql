-- ============================================================================
-- 082 — HOS-55 (HOS-4011, AC-6.12, AC-22.3): occupancy and calendars name their unit
--
-- Carril 2 (extras): Drizzle cannot declare triggers. Idempotent — re-applied
-- on every `pnpm db:apply-extras` (CREATE OR REPLACE FUNCTION + DROP TRIGGER
-- IF EXISTS), same shape as 045.
--
-- A row of `accommodation_occupancy`, `accommodation_calendar_sync` or
-- `accommodation_calendar_export` must have NO unit when its listing is
-- `SINGLE`, and must have one when it is `COMPLEX` or `HOTEL`. Six code paths
-- write these rows, two of them in crons: this is the last net, so that
-- forgetting one cannot mix the bookings of two units.
--
-- Code that predates the units only knows `SINGLE` listings and writes NULL, so
-- it is not affected.
--
-- `accommodation_calendar_sync.unit_id` has no foreign key on purpose (the
-- connection outlives the unit until its grant is revoked), so the trigger also
-- checks that the unit exists and is of the listing. A soft-deleted unit is
-- accepted: it still has to be disconnected.
--
-- Rejections raise SQLSTATE P0001 with a message naming the table and the rule.
-- ============================================================================

CREATE OR REPLACE FUNCTION enforce_unit_scope()
  RETURNS TRIGGER AS $$
DECLARE
  listing_family accommodations.family%TYPE;
BEGIN
  -- Rows waiting for the remote revocation pass: their unit may be gone. The IF
  -- is nested, not an AND: PL/pgSQL fails on a column the table does not have.
  IF TG_TABLE_NAME = 'accommodation_calendar_sync' THEN
    IF NEW.remote_deletion_pending_at IS NOT NULL THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT family INTO listing_family
    FROM accommodations
   WHERE id = NEW.accommodation_id;

  -- No listing: let the foreign key report it.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF listing_family = 'SINGLE' THEN
    IF NEW.unit_id IS NOT NULL THEN
      RAISE EXCEPTION '%: a SINGLE listing cannot have a unit_id', TG_TABLE_NAME
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.unit_id IS NULL THEN
    RAISE EXCEPTION '%: a % listing requires a unit_id', TG_TABLE_NAME, listing_family
      USING ERRCODE = 'P0001';
  END IF;

  -- The other two tables have a composite foreign key for this.
  IF TG_TABLE_NAME = 'accommodation_calendar_sync' THEN
    IF NOT EXISTS (
      SELECT 1 FROM accommodation_unit
       WHERE id = NEW.unit_id AND accommodation_id = NEW.accommodation_id
    ) THEN
      RAISE EXCEPTION '%: the unit_id is not a unit of this listing', TG_TABLE_NAME
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_unit_scope ON accommodation_occupancy;
CREATE TRIGGER trg_enforce_unit_scope
  BEFORE INSERT OR UPDATE ON accommodation_occupancy
  FOR EACH ROW EXECUTE FUNCTION enforce_unit_scope();

DROP TRIGGER IF EXISTS trg_enforce_unit_scope ON accommodation_calendar_sync;
CREATE TRIGGER trg_enforce_unit_scope
  BEFORE INSERT OR UPDATE ON accommodation_calendar_sync
  FOR EACH ROW EXECUTE FUNCTION enforce_unit_scope();

DROP TRIGGER IF EXISTS trg_enforce_unit_scope ON accommodation_calendar_export;
CREATE TRIGGER trg_enforce_unit_scope
  BEFORE INSERT OR UPDATE ON accommodation_calendar_export
  FOR EACH ROW EXECUTE FUNCTION enforce_unit_scope();
