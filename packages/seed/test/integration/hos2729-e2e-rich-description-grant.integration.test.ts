/**
 * HOS-2729: the E2E fixture `ensureRichDescriptionGrants` (apps/e2e) must run against real
 * Postgres. A bare `$3` used in two contexts of its INSERT fails with SQLSTATE 42P08, which
 * neither the type checker nor biome sees and which stops `e2e:seed` before the owner trials.
 *
 * Invokes THIS fixture (not migration 0222) on a migrated scratch database, twice, and asserts
 * that the Pro and Premium versions of venue and experience hold the key exactly once, that
 * both Basico plans hold none, and that EVERY other plan version in the catalog (trials and
 * accommodation included) keeps the grants it had before the fixture ran.
 */
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureRichDescriptionGrants } from '../../../../apps/e2e/fixtures/rich-description-grant.ts';
import { scratchDatabase } from './support/scratch-database.js';

const KEY = 'can_use_rich_description';
const ALLOWED_SLUGS = ['venue-pro', 'venue-premium', 'experience-pro', 'experience-premium'];
const BASICO_SLUGS = ['venue-basico', 'experience-basico'];
const database = scratchDatabase({ name: 'hospeda_it_hos2729_e2e' });
let scratch: Pool | undefined;

/** Key grants held by EVERY plan version in the catalog, trial and other verticals included. */
async function grantsByVersion(
    pool: Pool
): Promise<Map<string, { slug: string; granted: number }>> {
    const result = await pool.query<{ id: string; slug: string; granted: string }>(
        `SELECT v.id, p.slug, count(e.id)::text AS granted
           FROM plan p
           JOIN plan_version v ON v.plan_id = p.id AND v.vertical = p.vertical
      LEFT JOIN plan_version_entitlement e ON e.plan_version_id = v.id AND e.key = $1
       GROUP BY v.id, p.slug`,
        [KEY]
    );
    return new Map(
        result.rows.map((row) => [row.id, { slug: row.slug, granted: Number(row.granted) }])
    );
}

beforeAll(async () => {
    await database.create();
    await database.migrate();
    scratch = new Pool({ connectionString: database.url });
}, 600_000);

afterAll(async () => {
    await scratch?.end();
    await database.drop();
});

describe('E2E fixture ensureRichDescriptionGrants (HOS-2729)', () => {
    it('grants only the four Pro and Premium plans once per version, idempotently', async () => {
        if (!scratch) throw new Error('scratch database was not initialized');
        // A historical version (`current = false`) of a granted plan, without the key: the
        // fixture must reach EVERY version of the four plans, as migration 0222 does, because
        // subscribers stay pinned to older versions.
        const historical = await scratch.query<{ id: string }>(
            `INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, grace_days,
                                      trial_days, allows_pause, inherits_tourist_vip, payment_methods)
             SELECT v.plan_id, v.vertical, v.rank, v.sellable, false, v.grace_days,
                    v.trial_days, v.allows_pause, v.inherits_tourist_vip, v.payment_methods
               FROM plan_version v
               JOIN plan p ON p.id = v.plan_id AND p.vertical = v.vertical
              WHERE p.slug = 'venue-pro' AND v.current
          RETURNING id`
        );
        const historicalId = historical.rows[0]?.id;
        if (!historicalId) throw new Error('historical venue-pro version was not created');
        const before = await grantsByVersion(scratch);
        expect(before.get(historicalId)).toEqual({ slug: 'venue-pro', granted: 0 });

        await ensureRichDescriptionGrants(scratch);
        const first = await grantsByVersion(scratch);
        await ensureRichDescriptionGrants(scratch);
        const second = await grantsByVersion(scratch);

        expect(second).toEqual(first);
        expect(first.size).toBe(before.size);
        expect(first.get(historicalId), 'historical version gets exactly one grant').toEqual({
            slug: 'venue-pro',
            granted: 1
        });
        const slugs = new Set([...first.values()].map(({ slug }) => slug));
        for (const slug of [...ALLOWED_SLUGS, ...BASICO_SLUGS])
            expect(slugs.has(slug), `${slug} has versions`).toBe(true);
        for (const [id, { slug, granted }] of first) {
            if (ALLOWED_SLUGS.includes(slug)) {
                expect(granted, `${slug} ${id}`).toBe(1);
            } else {
                // Every other plan (both Basico, the trials, accommodation) keeps its initial grants.
                expect(granted, `${slug} ${id}`).toBe(before.get(id)?.granted);
            }
            if (BASICO_SLUGS.includes(slug)) expect(granted, `${slug} ${id}`).toBe(0);
        }
    }, 60_000);
});
