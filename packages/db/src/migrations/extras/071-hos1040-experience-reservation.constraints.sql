-- Carril 2 (HOS-1040): CHECK constraints of departure reservations. Idempotent.
ALTER TABLE experience_departure_reservation
    DROP CONSTRAINT IF EXISTS experience_reservation_party_size_check;
ALTER TABLE experience_departure_reservation
    ADD CONSTRAINT experience_reservation_party_size_check CHECK (party_size > 0);
ALTER TABLE experience_departure_reservation
    DROP CONSTRAINT IF EXISTS experience_reservation_expires_after_request_check;
ALTER TABLE experience_departure_reservation
    ADD CONSTRAINT experience_reservation_expires_after_request_check
    CHECK (expires_at > requested_at);
