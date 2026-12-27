-- 022-feature-flags-tables.table.sql
-- Ensures feature flag indexes and the audit table (idempotent).
-- The feature_flags table is installed by the versioned migrations.

DO $$
BEGIN

-- ─── feature_flags ──────────────────────────────────────────────────────────
IF to_regclass('public.feature_flags') IS NULL THEN
    RAISE EXCEPTION '022: public.feature_flags is missing; apply versioned migrations first';
END IF;

-- ─── unique index on key ───────────────────────────────────────────────────
IF EXISTS (
    SELECT 1 FROM pg_index
    WHERE indexrelid = to_regclass('public.idx_feature_flags_key_unique')
      AND indrelid = 'public.feature_flags'::regclass
      AND indpred IS NULL
) THEN
    DROP INDEX public.idx_feature_flags_key_unique;
END IF;
CREATE UNIQUE INDEX IF NOT EXISTS idx_feature_flags_key_unique
    ON public.feature_flags (key) WHERE deleted_at IS NULL;

-- ─── feature_flag_audit_log ─────────────────────────────────────────────────
IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'feature_flag_audit_log'
) THEN
    CREATE TABLE public.feature_flag_audit_log (
        id              uuid        NOT NULL DEFAULT gen_random_uuid(),
        flag_id         uuid        NOT NULL,
        action          varchar(50) NOT NULL,
        previous_value  jsonb,
        new_value       jsonb,
        reason          varchar(500),
        performed_by_id uuid        NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT pk_feature_flag_audit_log PRIMARY KEY (id)
    );

    COMMENT ON TABLE  feature_flag_audit_log IS 'Audit trail for feature flag changes (create, update, toggle)';
END IF;

-- ─── audit log FK + index ──────────────────────────────────────────────────
IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE tablename = 'feature_flag_audit_log' AND indexname = 'idx_feature_flag_audit_log_flag_id'
) THEN
    CREATE INDEX idx_feature_flag_audit_log_flag_id
        ON public.feature_flag_audit_log (flag_id);
END IF;

RAISE NOTICE '022: feature_flags and feature_flag_audit_log tables ensured.';
END;
$$;
