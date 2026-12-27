-- Carril 2 (HOS-1040): the yearly season of an experience is both bounds or neither,
-- each written MM-DD. Idempotent: the constraint is dropped and recreated.
ALTER TABLE experiences DROP CONSTRAINT IF EXISTS experiences_season_chk;
ALTER TABLE experiences ADD CONSTRAINT experiences_season_chk CHECK (
    (season_start IS NULL AND season_end IS NULL)
    OR (
        season_start IS NOT NULL
        AND season_end IS NOT NULL
        AND season_start ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
        AND season_end ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    )
);
