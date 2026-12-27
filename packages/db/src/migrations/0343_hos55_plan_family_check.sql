-- HOS-55 (HOS-4008, AC-19.4): `ck_plan_family` — an ordinary accommodation plan
-- (`role IS NULL`) must carry a family (`SINGLE`, `COMPLEX` or `HOTEL`); every other
-- plan must carry none. The three existing owner plans were backfilled to `SINGLE`
-- by 0337, so on a migrated catalog this CHECK binds immediately.
--
-- A plan created by the old API between 0337 (column) and this CHECK has no family,
-- and the immutability trigger of extras 080 forbids repairing it in place. Postgres
-- would report a generic "check constraint is violated by some row", so this block
-- names the affected plans and fails first, for a human to act.
DO $$
DECLARE
    affected text;
BEGIN
    SELECT string_agg(slug || ' (' || name || ')', ', ' ORDER BY slug)
      INTO affected
      FROM plan
     WHERE vertical = 'accommodation' AND role IS NULL AND family IS NULL;

    IF affected IS NOT NULL THEN
        RAISE EXCEPTION 'ck_plan_family: accommodation plans without a family: % (to repair: drop trigger trg_plan_family_immutable, set plan.family on each, run the migrations again, then db:apply-extras puts the trigger back)', affected
            USING ERRCODE = 'P0001';
    END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "ck_plan_family" CHECK (("plan"."vertical" = 'accommodation' AND "plan"."role" IS NULL) = ("plan"."family" IS NOT NULL) AND ("plan"."family" IS NULL OR "plan"."family" IN ('SINGLE', 'COMPLEX', 'HOTEL')));
