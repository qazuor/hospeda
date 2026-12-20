-- Carril 2 (HOS-2275): CHECK constraints of the venue reservation tables,
-- applied after the migration that creates them. Idempotent: each constraint is
-- added only when it is not there yet. Names are scoped to their table.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation_setting'::regclass AND conname = 'venue_reservation_setting_total_capacity_check') THEN
        ALTER TABLE venue_reservation_setting ADD CONSTRAINT venue_reservation_setting_total_capacity_check
            CHECK (total_capacity BETWEEN 1 AND 5000);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation'::regclass AND conname = 'venue_reservation_party_size_check') THEN
        ALTER TABLE venue_reservation ADD CONSTRAINT venue_reservation_party_size_check
            CHECK (party_size > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation'::regclass AND conname = 'venue_reservation_expires_after_request_check') THEN
        ALTER TABLE venue_reservation ADD CONSTRAINT venue_reservation_expires_after_request_check
            CHECK (expires_at > requested_at);
    END IF;
    -- A live reservation always carries the guest's name and phone. They may be
    -- NULL only once the retention cron has anonymized the row.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation'::regclass AND conname = 'venue_reservation_pii_or_anonymized_check') THEN
        ALTER TABLE venue_reservation ADD CONSTRAINT venue_reservation_pii_or_anonymized_check
            CHECK (anonymized_at IS NOT NULL OR (contact_name IS NOT NULL AND contact_phone IS NOT NULL));
    END IF;
END $$;
