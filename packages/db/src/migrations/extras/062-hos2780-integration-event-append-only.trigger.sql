-- HOS-2780 (spec 7.12, AC-3): integration_event is append-only; reapply safely.
--
-- UPDATE and DELETE are rejected unless the session opted in with the one flag that
-- owns that exact mutation:
--   app.integration_retention    = 'on'  allows DELETE only (daily retention job)
--   app.integration_pseudonymise = 'on'  allows an UPDATE that changes `data` and
--                                        nothing else (account closure overwrites
--                                        personal fields; seq, type, keys and dates
--                                        never move)
-- Set them with SET LOCAL inside the transaction that needs them. TRUNCATE is not
-- a row operation and stays available to test setup.
--
-- A missing table RAISES (HOS-1794) instead of skipping.
CREATE OR REPLACE FUNCTION public."integration_event_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		IF current_setting('app.integration_retention', true) = 'on' THEN
			RETURN OLD;
		END IF;
		RAISE EXCEPTION 'integration_event is append-only: DELETE needs app.integration_retention'
			USING ERRCODE = 'P0001';
	END IF;

	IF current_setting('app.integration_pseudonymise', true) = 'on' THEN
		IF (to_jsonb(NEW) - 'data') = (to_jsonb(OLD) - 'data') THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'integration_event pseudonymisation may change data only'
			USING ERRCODE = 'P0001';
	END IF;
	RAISE EXCEPTION 'integration_event is append-only: UPDATE needs app.integration_pseudonymise'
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
	FOR EACH ROW EXECUTE FUNCTION public."integration_event_reject_mutation"();
