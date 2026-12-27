-- ============================================================================
-- 081 — HOS-55 (HOS-4012, AC-2.4): unit names are unique within a listing
--
-- Carril 2 (extras): an expression index over `lower(btrim(name))`. Idempotent
-- (IF NOT EXISTS), re-applied on every `pnpm db:apply-extras`.
--
-- "Cabaña 1" and " cabaña 1 " are the same name for the owner. Deleted units
-- free their name. The index is what settles two simultaneous requests; the
-- service maps its violation (23505) to 409 UNIT_NAME_TAKEN.
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS "accommodationUnit_accommodationId_name_uq"
  ON accommodation_unit (accommodation_id, lower(btrim(name)))
  WHERE deleted_at IS NULL;
