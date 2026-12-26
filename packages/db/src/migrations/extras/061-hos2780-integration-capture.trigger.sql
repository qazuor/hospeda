-- HOS-2780 (D-2, D-10, spec 7.3): ONE generic capture trigger for the outbound
-- integrations, attached only to the tables whose translator has shipped.
--
-- integration_capture() holds no event logic. Attached to a captured table, it
-- records the row change in integration_fact in the same transaction as the change
-- (a rollback leaves no fact). TypeScript translators in @repo/service-core turn
-- facts into events; this file only captures. Its one decision is WHETHER to
-- capture: the session flag below, the watched-column check and, since HOS-3026,
-- the internal-account owner check.
--
-- D-10 (owner, 2026-12-05): a table's trigger is attached in the PR that ships its
-- translator, never before, so raw facts never wait for a missing translator. The
-- spec list below carries EVERY target table (its columns are validated on every
-- apply, so a typo fails here); the `active` flag says which are attached. It MUST
-- equal INTEGRATION_ACTIVE_CAPTURE_TABLES, and the table/column lists MUST equal
-- INTEGRATION_CAPTURED_TABLES (packages/schemas/src/integration/
-- integration-captured-tables.ts). AC-4 checks both, and pg_trigger against the
-- active set. PR 1 activated none; PR 2 activated users, the listing tables,
-- partners, trial and the three catalog tables; PR 3 activates the billing tables
-- (subscription, covered_period, refund, reconciliation_mark,
-- reconciliation_mark_payment): every target table.
--
-- integration_capture_attach(table, keys, watched) creates, per table:
--   "integration_capture"         AFTER INSERT.
--   "integration_capture_update"  AFTER UPDATE, only when the table watches columns,
--                                 with a generated WHEN (OLD.a IS DISTINCT FROM NEW.a
--                                 OR ...) clause, so plpgsql is not even invoked for
--                                 an UPDATE that changes no watched column. (A WHEN
--                                 clause cannot name OLD on an INSERT trigger, hence
--                                 the split.) The in-function check stays as defence.
-- integration_capture_detach(table) drops both. Integration tests use the same two
-- functions to attach a table for the length of a test.
--
-- Trigger arguments (both comma-separated column lists, no spaces):
--   TG_ARGV[0] keys:    copied into old/new on every capture, never watched. The
--                       first key is always `id` and becomes integration_fact.row_id.
--   TG_ARGV[1] watched: on UPDATE the function returns early unless one of them is
--                       distinct from its old value. Empty = INSERTs only.
-- old/new carry ONLY keys + watched columns, never the whole row.
--
-- Session flag: `SET LOCAL app.integration_capture = 'off'` skips capture. Only data
-- migrations and seeds that rewrite history in bulk may set it; the backfill covers
-- what they skip.
--
-- Idempotent: CREATE OR REPLACE + DROP TRIGGER IF EXISTS. A missing table or column
-- RAISES (HOS-1794): a silent skip would leave a table uncaptured while
-- db:apply-extras exits 0. A table that is not active loses its triggers here, so a
-- re-apply converges on the active set.

-- HOS-3026: internal test accounts (`users.is_internal_account`) publish nothing.
-- integration_capture_owner_is_internal(table, row) answers whether the OWNER of a
-- captured row is a marked account, so the trigger records no fact for it. The
-- historical backfill (service-core backfill-integration-sources.ts) calls the SAME
-- function over `to_jsonb(t)`, so capture and backfill cannot disagree on who owns
-- what. `p_row` is the WHOLE row (to_jsonb(NEW)), never the reduced captured side.
--
-- Owner of each captured table:
--   users                                  the row itself
--   accommodations, venues, experiences    owner_id
--   partners                               owner_user_id
--   trial, subscription                    user_id
--   covered_period                         its subscription's user
--   refund                                 its payment's (or manual payment's) owner
--   reconciliation_mark                    its subscription's user, else its addon
--                                          instance's owner
--   reconciliation_mark_payment            its payment's owner, else its mark's owner
--   billing_option, plan_version,          catalog rows: no owner, always captured
--   addon_product
-- A payment's owner is its subscription's user, else its addon instance's owner; a
-- manual payment's is its subscription's user. A row whose owner cannot be resolved
-- (NULL link) is NOT internal: unmarked behaviour is the default, never the skip.
--
-- Marking is not a captured change: `is_internal_account` is not a watched column of
-- `users`, so marking an account that already published events sends nothing new
-- (not even account.closed).
--
-- UNMARKING (owner decision, 2026-12-13) reactivates capture from that moment on and
-- does NOT resend what was skipped while the account was marked. Later facts may
-- therefore reach the CRM as UPDATES of entities it never saw created (a listing
-- published while marked, then edited after). Recovery is an explicit historical
-- backfill run after unmarking: it re-reads current rows (now unmarked, so no longer
-- filtered) and skips any event already stored. Restricting it to ONE
-- account is possible only at service level: `restrictTo` (IntegrationBackfill-
-- Restriction) takes row ids PER TABLE, not an owner, so the caller lists the user's
-- id under `users` plus the ids of its rows under each owned table. Neither the
-- admin route (`POST /admin/integrations/clients/{id}/backfill`, body `{dryRun}`)
-- nor `pnpm integrations:backfill` exposes it today.
--
-- A LISTING MOVED between owners (owner_id is watched): the check reads the NEW
-- owner. Normal -> internal captures nothing, so the CRM never learns the listing
-- left the normal owner and keeps it under them. Internal -> normal captures an
-- UPDATE of a listing the CRM may never have seen created; the same restricted
-- backfill recovers it. No code handles either case; both are rare by design
-- (internal accounts are smoke accounts).
CREATE OR REPLACE FUNCTION public."integration_capture_payment_owner"(
	p_payment_id uuid,
	p_manual_payment_id uuid
) RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
	SELECT coalesce(
		(SELECT coalesce(s.user_id, ai.owner_id)
		 FROM public."payment" p
		 LEFT JOIN public."subscription" s ON s.id = p.subscription_id
		 LEFT JOIN public."addon_instance" ai ON ai.id = p.addon_instance_id
		 WHERE p.id = p_payment_id),
		(SELECT s.user_id
		 FROM public."manual_payment" mp
		 JOIN public."subscription" s ON s.id = mp.subscription_id
		 WHERE mp.id = p_manual_payment_id)
	);
$$;

CREATE OR REPLACE FUNCTION public."integration_capture_owner_is_internal"(p_table text, p_row jsonb)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
	v_owner uuid;
BEGIN
	CASE p_table
		WHEN 'users' THEN
			RETURN coalesce((p_row ->> 'is_internal_account')::boolean, false);
		WHEN 'accommodations', 'venues', 'experiences' THEN
			v_owner := (p_row ->> 'owner_id')::uuid;
		WHEN 'partners' THEN
			v_owner := (p_row ->> 'owner_user_id')::uuid;
		WHEN 'trial', 'subscription' THEN
			v_owner := (p_row ->> 'user_id')::uuid;
		WHEN 'covered_period' THEN
			SELECT s.user_id INTO v_owner
			FROM public."subscription" s
			WHERE s.id = (p_row ->> 'subscription_id')::uuid;
		WHEN 'refund' THEN
			v_owner := public."integration_capture_payment_owner"(
				(p_row ->> 'payment_id')::uuid,
				(p_row ->> 'manual_payment_id')::uuid
			);
		WHEN 'reconciliation_mark' THEN
			SELECT coalesce(
				(SELECT s.user_id FROM public."subscription" s
				 WHERE s.id = (p_row ->> 'subscription_id')::uuid),
				(SELECT ai.owner_id FROM public."addon_instance" ai
				 WHERE ai.id = (p_row ->> 'addon_instance_id')::uuid)
			) INTO v_owner;
		WHEN 'reconciliation_mark_payment' THEN
			v_owner := public."integration_capture_payment_owner"(
				(p_row ->> 'payment_id')::uuid,
				(p_row ->> 'manual_payment_id')::uuid
			);
			IF v_owner IS NULL THEN
				SELECT coalesce(s.user_id, ai.owner_id) INTO v_owner
				FROM public."reconciliation_mark" m
				LEFT JOIN public."subscription" s ON s.id = m.subscription_id
				LEFT JOIN public."addon_instance" ai ON ai.id = m.addon_instance_id
				WHERE m.id = (p_row ->> 'mark_id')::uuid;
			END IF;
		ELSE
			RETURN false;
	END CASE;

	IF v_owner IS NULL THEN
		RETURN false;
	END IF;
	RETURN EXISTS (
		SELECT 1 FROM public."users" u WHERE u.id = v_owner AND u.is_internal_account
	);
END;
$$;

-- search_path is pinned and the target table schema-qualified: a session running
-- with another search_path must never make capture, and so the domain write, fail.
CREATE OR REPLACE FUNCTION public."integration_capture"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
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

	-- HOS-3026: nothing owned by an internal test account is captured. Read over the
	-- whole NEW row, before it is reduced to the captured columns.
	IF public."integration_capture_owner_is_internal"(TG_TABLE_NAME, v_new) THEN
		RETURN NULL;
	END IF;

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

	INSERT INTO public."integration_fact" ("table_name", "op", "row_id", "old", "new")
	VALUES (TG_TABLE_NAME, TG_OP, v_new ->> 'id', v_old, v_new);

	RETURN NULL;
END;
$$;

-- Validates a table spec and returns the WHEN expression over its watched columns
-- (NULL when it watches nothing). `json` has no equality operator: compared as jsonb.
CREATE OR REPLACE FUNCTION public."integration_capture_when"(p_table text, p_keys text, p_watched text)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
	v_column text;
	v_type text;
	v_when text;
	v_watched text[] := coalesce(string_to_array(nullif(p_watched, ''), ','), ARRAY[]::text[]);
BEGIN
	IF to_regclass(format('public.%I', p_table)) IS NULL THEN
		RAISE EXCEPTION 'integration capture: captured table % does not exist', p_table;
	END IF;
	IF split_part(p_keys, ',', 1) <> 'id' THEN
		RAISE EXCEPTION 'integration capture: the first key of % must be id', p_table;
	END IF;
	FOREACH v_column IN ARRAY string_to_array(p_keys, ',') || v_watched LOOP
		SELECT data_type INTO v_type
		FROM information_schema.columns
		WHERE table_schema = 'public' AND table_name = p_table AND column_name = v_column;
		IF NOT FOUND THEN
			RAISE EXCEPTION 'integration capture: column %.% does not exist', p_table, v_column;
		END IF;
		IF v_column = ANY (v_watched) THEN
			v_when := concat_ws(
				' OR ',
				v_when,
				CASE WHEN v_type = 'json'
					THEN format('OLD.%I::jsonb IS DISTINCT FROM NEW.%I::jsonb', v_column, v_column)
					ELSE format('OLD.%I IS DISTINCT FROM NEW.%I', v_column, v_column)
				END
			);
		END IF;
	END LOOP;
	RETURN v_when;
END;
$$;

-- Attaches the capture triggers to one table (idempotent).
CREATE OR REPLACE FUNCTION public."integration_capture_attach"(p_table text, p_keys text, p_watched text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
	v_when text := public."integration_capture_when"(p_table, p_keys, p_watched);
BEGIN
	IF to_regclass('public.integration_fact') IS NULL THEN
		RAISE EXCEPTION 'integration capture: table integration_fact does not exist (run db:migrate first)';
	END IF;
	EXECUTE format('DROP TRIGGER IF EXISTS "integration_capture" ON public.%I', p_table);
	EXECUTE format(
		'CREATE TRIGGER "integration_capture" AFTER INSERT ON public.%I '
		'FOR EACH ROW EXECUTE FUNCTION public."integration_capture"(%L, %L)',
		p_table, p_keys, p_watched
	);
	EXECUTE format('DROP TRIGGER IF EXISTS "integration_capture_update" ON public.%I', p_table);
	IF v_when IS NOT NULL THEN
		EXECUTE format(
			'CREATE TRIGGER "integration_capture_update" AFTER UPDATE ON public.%I '
			'FOR EACH ROW WHEN (%s) EXECUTE FUNCTION public."integration_capture"(%L, %L)',
			p_table, v_when, p_keys, p_watched
		);
	END IF;
END;
$$;

-- Detaches the capture triggers from one table (idempotent).
CREATE OR REPLACE FUNCTION public."integration_capture_detach"(p_table text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
	EXECUTE format('DROP TRIGGER IF EXISTS "integration_capture" ON public.%I', p_table);
	EXECUTE format('DROP TRIGGER IF EXISTS "integration_capture_update" ON public.%I', p_table);
END;
$$;

DO $$
DECLARE
	v_spec record;
	v_table text;
	v_active text[] := ARRAY[]::text[];
BEGIN
	IF to_regclass('public.integration_fact') IS NULL THEN
		RAISE EXCEPTION 'integration capture: table integration_fact does not exist (run db:migrate first)';
	END IF;

	FOR v_spec IN
		SELECT * FROM (VALUES
			('users', 'id,created_at', 'email,display_name,first_name,last_name,contact_info,location,lifecycle_state,deleted_at', true),
			('accommodations', 'id', 'name,slug,contact_info,destination_id,owner_id,publication_status', true),
			('venues', 'id', 'name,slug,contact_info,destination_id,owner_id,publication_status', true),
			('experiences', 'id', 'name,slug,contact_info,destination_id,owner_id,publication_status', true),
			('partners', 'id', 'name,slug,contact_info,owner_user_id,presence_moderated,content_approved_at,revoked_at,deleted_at', true),
			('trial', 'id,user_id,vertical,started_at', 'status,ends_at', true),
			('subscription', 'id,user_id,vertical,class,payment_method,succeeds_id,cancellation_reason,service_ends_at,succeeded_at,created_at', 'status,plan_version_id,billing_option_id,succeeded_by_id,agreement_version_id', true),
			('covered_period', 'id,subscription_id,period_start,payment_id,manual_payment_id,credited_at', 'released_at', true),
			('refund', 'id,payment_id,manual_payment_id,amount,executed_at', 'status', true),
			('reconciliation_mark', 'id,subscription_id,addon_instance_id,reason,placed_at,lifted_at', 'chargeback_outcome', true),
			('reconciliation_mark_payment', 'id,mark_id,payment_id,manual_payment_id,hung_at', '', true),
			('billing_option', 'id,plan_version_id,cycle,currency', 'amount', true),
			('plan_version', 'id,plan_id,vertical,visibility', 'sellable,current', true),
			('addon_product', 'id,addon_id', 'version_id,price,retired_at', true)
		) AS spec(table_name, keys, watched, active)
	LOOP
		-- Every target table is validated, active or not (a typo fails the apply).
		PERFORM public."integration_capture_when"(v_spec.table_name, v_spec.keys, v_spec.watched);
		IF v_spec.active THEN
			PERFORM public."integration_capture_attach"(v_spec.table_name, v_spec.keys, v_spec.watched);
			v_active := v_active || v_spec.table_name::text;
		END IF;
	END LOOP;

	-- Converge: a table that is not active carries no capture trigger.
	FOR v_table IN
		SELECT DISTINCT c.relname
		FROM pg_trigger t
		JOIN pg_class c ON c.oid = t.tgrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public'
			AND t.tgname IN ('integration_capture', 'integration_capture_update')
			AND NOT t.tgisinternal
			AND NOT (c.relname::text = ANY (v_active))
	LOOP
		PERFORM public."integration_capture_detach"(v_table);
	END LOOP;
END $$;
