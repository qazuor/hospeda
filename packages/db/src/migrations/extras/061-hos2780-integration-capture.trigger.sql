-- HOS-2780 (D-2, spec 7.3): ONE generic capture trigger for the outbound integrations.
--
-- integration_capture() holds NO business logic. Attached AFTER INSERT OR UPDATE to
-- every captured table, it records the row change in integration_fact in the same
-- transaction as the change (a rollback leaves no fact). TypeScript translators in
-- @repo/service-core turn facts into events; this file only captures.
--
-- Trigger arguments (both comma-separated column lists, no spaces):
--   TG_ARGV[0] keys:    copied into old/new on every capture, never watched. The
--                       first key is always `id` and becomes integration_fact.row_id.
--   TG_ARGV[1] watched: on UPDATE the function returns early unless one of them is
--                       distinct from its old value. Empty = INSERTs only.
-- old/new carry ONLY keys + watched columns, never the whole row.
--
-- The table/column lists below MUST equal INTEGRATION_CAPTURED_TABLES
-- (packages/schemas/src/integration/integration-captured-tables.ts). An integration
-- test reads pg_trigger and fails on any drift (AC-4).
--
-- Session flag: `SET LOCAL app.integration_capture = 'off'` skips capture. Only data
-- migrations and seeds that rewrite history in bulk may set it; the backfill covers
-- what they skip.
--
-- Idempotent: CREATE OR REPLACE + DROP TRIGGER IF EXISTS. A missing table or column
-- RAISES (HOS-1794): a silent skip would leave a table uncaptured while
-- db:apply-extras exits 0. A table removed from the list loses its trigger here.

CREATE OR REPLACE FUNCTION "integration_capture"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	v_keys text[];
	v_watched text[];
	v_columns text[];
	v_new jsonb;
	v_old jsonb;
	v_changed boolean := false;
	v_column text;
BEGIN
	IF current_setting('app.integration_capture', true) = 'off' THEN
		RETURN NULL;
	END IF;

	v_keys := string_to_array(TG_ARGV[0], ',');
	v_watched := coalesce(string_to_array(nullif(TG_ARGV[1], ''), ','), ARRAY[]::text[]);
	v_columns := v_keys || v_watched;
	v_new := to_jsonb(NEW);

	IF TG_OP = 'UPDATE' THEN
		v_old := to_jsonb(OLD);
		FOREACH v_column IN ARRAY v_watched LOOP
			IF (v_old -> v_column) IS DISTINCT FROM (v_new -> v_column) THEN
				v_changed := true;
				EXIT;
			END IF;
		END LOOP;
		IF NOT v_changed THEN
			RETURN NULL;
		END IF;
		SELECT jsonb_object_agg(c, v_old -> c) INTO v_old FROM unnest(v_columns) AS c;
	END IF;

	SELECT jsonb_object_agg(c, v_new -> c) INTO v_new FROM unnest(v_columns) AS c;

	INSERT INTO "integration_fact" ("table_name", "op", "row_id", "old", "new")
	VALUES (TG_TABLE_NAME, TG_OP, v_new ->> 'id', v_old, v_new);

	RETURN NULL;
END;
$$;

DO $$
DECLARE
	v_spec record;
	v_column text;
	v_table text;
	v_names text[] := ARRAY[]::text[];
BEGIN
	IF to_regclass('public.integration_fact') IS NULL THEN
		RAISE EXCEPTION 'integration capture: table integration_fact does not exist (run db:migrate first)';
	END IF;

	FOR v_spec IN
		SELECT * FROM (VALUES
			('users', 'id', 'email,display_name,first_name,last_name,contact_info,location,lifecycle_state,deleted_at'),
			('accommodations', 'id', 'name,slug,contact_info,location,destination_id,owner_id,publication_status'),
			('venues', 'id', 'name,slug,contact_info,location,destination_id,owner_id,publication_status'),
			('experiences', 'id', 'name,slug,contact_info,meeting_point,destination_id,owner_id,publication_status'),
			('partners', 'id', 'name,slug,contact_info,owner_user_id,presence_moderated,content_approved_at,revoked_at,deleted_at'),
			('trial', 'id,user_id,vertical,started_at', 'status,ends_at'),
			('subscription', 'id,user_id,vertical,class,payment_method,succeeds_id', 'status,plan_version_id,billing_option_id,succeeded_by_id'),
			('covered_period', 'id,subscription_id,period_start,payment_id,manual_payment_id,credited_at', 'released_at'),
			('refund', 'id,payment_id,manual_payment_id,amount', 'status'),
			('reconciliation_mark', 'id,subscription_id,addon_instance_id,reason,placed_at', ''),
			('billing_option', 'id,plan_version_id,cycle,currency', 'amount'),
			('plan_version', 'id,plan_id,vertical', 'sellable,current'),
			('addon_product', 'id,addon_id', 'version_id,price,retired_at')
		) AS spec(table_name, keys, watched)
	LOOP
		IF to_regclass(format('public.%I', v_spec.table_name)) IS NULL THEN
			RAISE EXCEPTION 'integration capture: captured table % does not exist', v_spec.table_name;
		END IF;
		IF split_part(v_spec.keys, ',', 1) <> 'id' THEN
			RAISE EXCEPTION 'integration capture: the first key of % must be id', v_spec.table_name;
		END IF;
		FOREACH v_column IN ARRAY
			string_to_array(v_spec.keys, ',')
			|| coalesce(string_to_array(nullif(v_spec.watched, ''), ','), ARRAY[]::text[])
		LOOP
			IF NOT EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = 'public'
					AND table_name = v_spec.table_name
					AND column_name = v_column
			) THEN
				RAISE EXCEPTION 'integration capture: column %.% does not exist', v_spec.table_name, v_column;
			END IF;
		END LOOP;

		EXECUTE format('DROP TRIGGER IF EXISTS "integration_capture" ON public.%I', v_spec.table_name);
		EXECUTE format(
			'CREATE TRIGGER "integration_capture" AFTER INSERT OR UPDATE ON public.%I '
			'FOR EACH ROW EXECUTE FUNCTION "integration_capture"(%L, %L)',
			v_spec.table_name,
			v_spec.keys,
			v_spec.watched
		);
		v_names := v_names || v_spec.table_name::text;
	END LOOP;

	-- A table that left the list must not keep capturing.
	FOR v_table IN
		SELECT c.relname
		FROM pg_trigger t
		JOIN pg_class c ON c.oid = t.tgrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public'
			AND t.tgname = 'integration_capture'
			AND NOT t.tgisinternal
			AND NOT (c.relname::text = ANY (v_names))
	LOOP
		EXECUTE format('DROP TRIGGER IF EXISTS "integration_capture" ON public.%I', v_table);
	END LOOP;
END $$;
