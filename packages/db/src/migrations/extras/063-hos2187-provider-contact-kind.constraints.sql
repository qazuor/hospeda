-- ============================================================================
-- 063 — HOS-2187 / HOS-920 entity_interactions: provider contact kind scope
--
-- Carril 2 (extras): Drizzle cannot declare CHECK constraints. Idempotent —
-- re-applied on every `pnpm db:apply-extras`.
--
-- `PROVIDER_CONTACT_CLICK` (a directory provider's outbound contact link) is
-- only meaningful on `HOST_TRADE` rows, and `HOST_TRADE` rows only make sense
-- with that kind. Postgres is the only place this holds for every writer.
--
-- NOT VALID is used so a (never expected) pre-existing row cannot block the
-- apply; the constraint still checks every new write.
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'entity_interactions_provider_kind_scope_check'
    ) THEN
        ALTER TABLE "entity_interactions"
            ADD CONSTRAINT "entity_interactions_provider_kind_scope_check"
            CHECK (
                ("kind"::text = 'PROVIDER_CONTACT_CLICK') = ("entity_type"::text = 'HOST_TRADE')
            ) NOT VALID;
    END IF;
END $$;
