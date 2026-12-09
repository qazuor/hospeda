-- Carril 2: schedule invariants, applied after 0279. Check names are scoped
-- to their owning relation so another table cannot suppress installation.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedules'::regclass AND conname = 'newsletter_schedules_time_of_day_check') THEN
        ALTER TABLE newsletter_schedules ADD CONSTRAINT newsletter_schedules_time_of_day_check
            CHECK (time_of_day_minutes BETWEEN 0 AND 1439);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedules'::regclass AND conname = 'newsletter_schedules_weekday_check') THEN
        ALTER TABLE newsletter_schedules ADD CONSTRAINT newsletter_schedules_weekday_check
            CHECK (CASE WHEN frequency = 'weekly' THEN weekday IS NOT NULL AND weekday BETWEEN 1 AND 7 ELSE weekday IS NULL END);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedules'::regclass AND conname = 'newsletter_schedules_day_of_month_check') THEN
        ALTER TABLE newsletter_schedules ADD CONSTRAINT newsletter_schedules_day_of_month_check
            CHECK (CASE WHEN frequency = 'monthly' THEN day_of_month IS NOT NULL AND day_of_month BETWEEN 1 AND 28 ELSE day_of_month IS NULL END);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedules'::regclass AND conname = 'newsletter_schedules_max_editions_check') THEN
        ALTER TABLE newsletter_schedules ADD CONSTRAINT newsletter_schedules_max_editions_check CHECK (max_editions > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedule_versions'::regclass AND conname = 'newsletter_schedule_versions_catch_up_check') THEN
        ALTER TABLE newsletter_schedule_versions ADD CONSTRAINT newsletter_schedule_versions_catch_up_check
            CHECK (catch_up_window_hours BETWEEN 1 AND 168);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedule_versions'::regclass AND conname = 'newsletter_schedule_versions_locales_check') THEN
        -- Array containment ignores duplicates; compare cardinality with the number of supported locales present.
        ALTER TABLE newsletter_schedule_versions ADD CONSTRAINT newsletter_schedule_versions_locales_check
            CHECK (
                cardinality(enabled_locales) > 0
                AND enabled_locales <@ ARRAY['es', 'en', 'pt']::text[]
                AND cardinality(enabled_locales) = (
                    (enabled_locales @> ARRAY['es']::text[])::integer
                    + (enabled_locales @> ARRAY['en']::text[])::integer
                    + (enabled_locales @> ARRAY['pt']::text[])::integer
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_schedule_bodies'::regclass AND conname = 'newsletter_schedule_bodies_locale_check') THEN
        ALTER TABLE newsletter_schedule_bodies ADD CONSTRAINT newsletter_schedule_bodies_locale_check CHECK (locale IN ('es', 'en', 'pt'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_campaigns'::regclass AND conname = 'newsletter_campaigns_run_fields_check') THEN
        ALTER TABLE newsletter_campaigns ADD CONSTRAINT newsletter_campaigns_run_fields_check
            CHECK (run_id IS NULL OR (schedule_id IS NOT NULL AND content_type IS NOT NULL AND locale_filter IN ('es', 'en', 'pt')));
    END IF;
END $$;

-- Future changes to this index must update this file: extras are reapplied.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'newsletter_campaigns' AND indexname = 'newsletter_campaigns_run_locale_uniq') THEN
        CREATE UNIQUE INDEX newsletter_campaigns_run_locale_uniq ON newsletter_campaigns (run_id, locale_filter) WHERE run_id IS NOT NULL;
    END IF;
END $$;
