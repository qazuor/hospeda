-- ============================================================================
-- 074 — HOS-3270 (HOS-3250, spec section 10.4, AC-2.4, AC-7.6): an issued
-- commercial proposal version and its stored PDF cannot be modified or deleted
--
-- Carril 2 (extras): Drizzle cannot declare triggers. Idempotent — re-applied
-- on every `pnpm db:apply-extras`. It fails loudly (HOS-1794) when one of its
-- tables is missing: `DROP TRIGGER IF EXISTS` only notices, `CREATE TRIGGER`
-- raises `relation ... does not exist`.
--
-- What it enforces:
--   - `commercial_proposal_version`: while `DRAFT`, anything goes (edit, issue,
--     discard). Once `ISSUED`, DELETE is always rejected and UPDATE only passes
--     as the erasure below.
--   - `commercial_proposal_document`: UPDATE is always rejected; DELETE only
--     passes under the erasure.
--
-- The one exception is the data retention erasure (US-7), modelled on
-- `hospeda.catalog_additive_grant` of extras 041: the transaction-local setting
-- `hospeda.commercial_proposal_erasure` must hold the id of the row's proposal
-- (`set_config(..., is_local => true)`). An unset setting reads NULL, and one
-- from a finished transaction reads ''. Neither equals an id, so both stay
-- closed. The id is compared as text, so a stray value never raises a cast
-- error instead of the refusal.
--
-- Under that setting an issued version may only lose its personal data:
-- `recipient_name` and `recipient_email` become '', `recipient_company` NULL,
-- `content` the old one with `items` emptied, and nothing else but
-- `updated_at` (written by the set_updated_at trigger of extras 002). The rest
-- of the row is compared whole, so a column added later is protected too.
--
-- Rejections raise SQLSTATE P0001 with a message naming the table.
--
-- TRUNCATE is not a row operation and is NOT blocked: the integration suites
-- and the seed reset wipe tables with it, and no application path issues one.
-- ============================================================================

CREATE OR REPLACE FUNCTION reject_issued_proposal_version_change()
  RETURNS TRIGGER AS $$
DECLARE
  erasable text[] := ARRAY['recipient_name', 'recipient_email', 'recipient_company', 'content', 'updated_at'];
BEGIN
  IF OLD.status = 'DRAFT' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- A NULL anywhere in this condition falls through to the refusal.
    IF current_setting('hospeda.commercial_proposal_erasure', true) = OLD.proposal_id::text
       AND NEW.recipient_name = ''
       AND NEW.recipient_email = ''
       AND NEW.recipient_company IS NULL
       AND NEW.content = jsonb_set(OLD.content, '{items}', '[]'::jsonb)
       AND (to_jsonb(NEW) - erasable) = (to_jsonb(OLD) - erasable)
    THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION '% is immutable once issued: % rejected on version %', TG_TABLE_NAME, TG_OP, OLD.id
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION reject_proposal_document_change()
  RETURNS TRIGGER AS $$
DECLARE
  owner_proposal uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT proposal_id INTO owner_proposal
      FROM commercial_proposal_version
     WHERE id = OLD.version_id;
    IF current_setting('hospeda.commercial_proposal_erasure', true) = owner_proposal::text THEN
      RETURN OLD;
    END IF;
  END IF;

  RAISE EXCEPTION '% is immutable: % rejected on version %', TG_TABLE_NAME, TG_OP, OLD.version_id
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_commercial_proposal_version_immutable ON commercial_proposal_version;
CREATE TRIGGER trg_commercial_proposal_version_immutable
  BEFORE UPDATE OR DELETE ON commercial_proposal_version
  FOR EACH ROW EXECUTE FUNCTION reject_issued_proposal_version_change();

DROP TRIGGER IF EXISTS trg_commercial_proposal_document_immutable ON commercial_proposal_document;
CREATE TRIGGER trg_commercial_proposal_document_immutable
  BEFORE UPDATE OR DELETE ON commercial_proposal_document
  FOR EACH ROW EXECUTE FUNCTION reject_proposal_document_change();
