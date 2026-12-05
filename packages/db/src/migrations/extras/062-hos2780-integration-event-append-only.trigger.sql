-- HOS-2780 (spec 7.12, AC-3): integration_event is append-only; reapply safely.
--
-- UPDATE and DELETE are rejected unless the session opted in with one of the two
-- flags that own a legitimate mutation:
--   app.integration_retention    = 'on'  daily retention job (deletes old events)
--   app.integration_pseudonymise = 'on'  account closure (overwrites personal fields)
-- Set them with SET LOCAL inside the transaction that needs them. TRUNCATE is not
-- a row operation and stays available to test setup.
--
-- A missing table RAISES (HOS-1794) instead of skipping.
CREATE OR REPLACE FUNCTION "integration_event_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF current_setting('app.integration_retention', true) = 'on'
		OR current_setting('app.integration_pseudonymise', true) = 'on' THEN
		IF TG_OP = 'DELETE' THEN
			RETURN OLD;
		END IF;
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'integration_event is append-only: % is not allowed', TG_OP
		USING ERRCODE = 'P0001';
END;
$$;

DO $$
BEGIN
	IF to_regclass('public.integration_event') IS NULL THEN
		RAISE EXCEPTION 'integration_event append-only: table integration_event does not exist (run db:migrate first)';
	END IF;
END $$;

DROP TRIGGER IF EXISTS "integration_event_append_only" ON "integration_event";
CREATE TRIGGER "integration_event_append_only"
	BEFORE UPDATE OR DELETE ON "integration_event"
	FOR EACH ROW EXECUTE FUNCTION "integration_event_reject_mutation"();
