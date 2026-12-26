-- HOS-3255: venue and experience review parity.
-- Order matters: rows without a breakdown are filled before the NOT NULL below.
-- A venue review with no breakdown copies its overall score into every dimension
-- that applies to its venue's business lines.
UPDATE "venue_reviews" AS r
SET "rating" = (
    SELECT jsonb_object_agg(
        d.id,
        LEAST(5, GREATEST(1, round(r."overall_rating")))::int
    )
    FROM (VALUES
        ('food', ARRAY['food']),
        ('drinks', ARRAY['nightlife']),
        ('music', ARRAY['nightlife']),
        ('service', NULL::text[]),
        ('ambiance', NULL::text[]),
        ('value', NULL::text[])
    ) AS d(id, lines)
    WHERE d.lines IS NULL OR v."business_lines" && d.lines
)
FROM "venues" AS v
WHERE v."id" = r."venue_id"
  AND (r."rating" IS NULL OR jsonb_typeof(r."rating") <> 'object' OR r."rating" = '{}'::jsonb);
--> statement-breakpoint
-- The per-review average is the mean of its dimensions, written to both columns.
UPDATE "venue_reviews" AS r
SET "average_rating" = a.average, "overall_rating" = a.average
FROM (
    SELECT s."id", round(avg(e.value::numeric), 2) AS average
    FROM "venue_reviews" AS s, jsonb_each_text(s."rating") AS e
    WHERE e.key IN ('food', 'drinks', 'music', 'service', 'ambiance', 'value')
    GROUP BY s."id"
) AS a
WHERE a."id" = r."id";
--> statement-breakpoint
-- Listing aggregates of every venue that has reviews: approved, non-deleted only.
UPDATE "venues" AS v
SET
    "reviews_count" = (
        SELECT count(*)
        FROM "venue_reviews" AS r
        WHERE r."venue_id" = v."id" AND r."moderation_state" = 'APPROVED' AND r."deleted_at" IS NULL
    ),
    "average_rating" = (
        SELECT COALESCE(round(avg(r."average_rating"), 2), 0)
        FROM "venue_reviews" AS r
        WHERE r."venue_id" = v."id" AND r."moderation_state" = 'APPROVED' AND r."deleted_at" IS NULL
    ),
    "rating" = (
        SELECT jsonb_object_agg(x.key, jsonb_build_object('average', x.average, 'count', x.votes))
        FROM (
            SELECT e.key, round(avg(e.value::numeric), 2) AS average, count(*) AS votes
            FROM "venue_reviews" AS r, jsonb_each_text(r."rating") AS e
            WHERE r."venue_id" = v."id"
              AND r."moderation_state" = 'APPROVED'
              AND r."deleted_at" IS NULL
              AND e.key IN ('food', 'drinks', 'music', 'service', 'ambiance', 'value')
            GROUP BY e.key
        ) AS x
    )
WHERE EXISTS (SELECT 1 FROM "venue_reviews" AS r WHERE r."venue_id" = v."id");
--> statement-breakpoint
-- An experience with no reviews may still carry the retired flat aggregate shape.
UPDATE "experiences" SET "rating" = NULL WHERE "reviews_count" = 0;
--> statement-breakpoint
ALTER TABLE "venue_reviews" ALTER COLUMN "rating" SET NOT NULL;
