-- Carril 2 (HOS-2277, HOS-2278): CHECK constraints of the named group and the
-- birthday benefit columns, applied after migration 0319 creates them. Idempotent:
-- each constraint is added only when it is not there yet. Names are scoped to their table.
DO $$
BEGIN
    -- The invite token belongs to a group: an ordinary reservation never has one.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation'::regclass AND conname = 'venue_reservation_group_token_needs_group_check') THEN
        ALTER TABLE venue_reservation ADD CONSTRAINT venue_reservation_group_token_needs_group_check
            CHECK (group_name IS NOT NULL OR group_invite_token IS NULL);
    END IF;
    -- A group is two people or more (owner decision #42). The organizer counts inside party_size.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation'::regclass AND conname = 'venue_reservation_group_min_party_check') THEN
        ALTER TABLE venue_reservation ADD CONSTRAINT venue_reservation_group_min_party_check
            CHECK (group_name IS NULL OR party_size >= 2);
    END IF;
    -- A birthday reservation always carries the benefit it was matched with, and the
    -- text copied at request time; any other reservation carries neither.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation'::regclass AND conname = 'venue_reservation_birthday_snapshot_check') THEN
        ALTER TABLE venue_reservation ADD CONSTRAINT venue_reservation_birthday_snapshot_check
            CHECK (
                is_birthday = (birthday_benefit_snapshot IS NOT NULL)
                AND (birthday_benefit_id IS NULL) = (birthday_benefit_snapshot IS NULL)
            );
    END IF;
    -- A member's display name is PII: NULL only once the retention cron has anonymized the row.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_reservation_member'::regclass AND conname = 'venue_reservation_member_name_or_anonymized_check') THEN
        ALTER TABLE venue_reservation_member ADD CONSTRAINT venue_reservation_member_name_or_anonymized_check
            CHECK (anonymized_at IS NOT NULL OR display_name IS NOT NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_birthday_benefit'::regclass AND conname = 'venue_birthday_benefit_min_party_size_check') THEN
        ALTER TABLE venue_birthday_benefit ADD CONSTRAINT venue_birthday_benefit_min_party_size_check
            CHECK (min_party_size IS NULL OR min_party_size BETWEEN 2 AND 50);
    END IF;
    -- Weekdays: 1 to 7 values, each 0 (Sunday) .. 6 (Saturday). NULL means every day. A CHECK cannot
    -- hold a subquery, so uniqueness of the values is enforced by Zod (the 7 cap bounds any repeat).
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'venue_birthday_benefit'::regclass AND conname = 'venue_birthday_benefit_valid_weekdays_check') THEN
        ALTER TABLE venue_birthday_benefit ADD CONSTRAINT venue_birthday_benefit_valid_weekdays_check
            CHECK (
                valid_weekdays IS NULL
                OR (
                    cardinality(valid_weekdays) BETWEEN 1 AND 7
                    AND valid_weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]
                )
            );
    END IF;
END $$;
