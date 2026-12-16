import type { Pool } from 'pg';

/**
 * Plans whose every version carries the formatted-description key in a live environment
 * (data-migration 0222, HOS-2729). The E2E database is built from versioned SQL migrations
 * plus `e2e:seed` and never runs the seed data-migrations, so the key is absent there and the
 * `basicInfo.richDescription` trait would refuse every venue and experience owner.
 */
const RICH_DESCRIPTION_PLAN_SLUGS = [
    { vertical: 'venue', slug: 'venue-pro' },
    { vertical: 'venue', slug: 'venue-premium' },
    { vertical: 'experience', slug: 'experience-pro' },
    { vertical: 'experience', slug: 'experience-premium' }
] as const;

/** Entitlement key the formatted description is gated by. */
const RICH_DESCRIPTION_KEY = 'can_use_rich_description';

/**
 * Grants the formatted-description key to every version of the venue and experience Pro and
 * Premium plans, through the bounded additive-grant lane of extras 041. Idempotent: a version
 * that already holds the key is skipped. The listing owner fixture trial floors on the highest
 * sellable version, so it inherits the key from Premium.
 *
 * @param pool - Pool connected to the E2E database.
 */
export async function ensureRichDescriptionGrants(pool: Pool): Promise<void> {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('hospeda.catalog_additive_grant', 'HOS-2729', true)");
        for (const { vertical, slug } of RICH_DESCRIPTION_PLAN_SLUGS) {
            await client.query(
                `INSERT INTO plan_version_entitlement (id, plan_version_id, key, plan_quota, trial_quota)
                 SELECT gen_random_uuid(), pv.id, $3::varchar, NULL, NULL
                 FROM plan_version pv
                 JOIN plan p ON p.id = pv.plan_id AND p.vertical = pv.vertical
                 WHERE pv.vertical::text = $1 AND p.slug = $2
                   AND NOT EXISTS (
                       SELECT 1 FROM plan_version_entitlement existing
                       WHERE existing.plan_version_id = pv.id AND existing.key = $3::varchar
                   )`,
                [vertical, slug, RICH_DESCRIPTION_KEY]
            );
        }
        await client.query("SELECT set_config('hospeda.catalog_additive_grant', '', true)");
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
