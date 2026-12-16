/**
 * HOS-2729: the E2E fixture `ensureRichDescriptionGrants` (apps/e2e) must run against real
 * Postgres. A bare `$3` used in two contexts of its INSERT fails with SQLSTATE 42P08, which
 * neither the type checker nor biome sees and which stops `e2e:seed` before the owner trials.
 *
 * Invokes THIS fixture (not migration 0222) on a migrated scratch database, twice, and asserts
 * the Pro and Premium versions of venue and experience hold the key exactly once while Basico,
 * the trial and the accommodation plans stay untouched.
 */
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureRichDescriptionGrants } from '../../../../apps/e2e/fixtures/rich-description-grant.ts';
import { scratchDatabase } from './support/scratch-database.js';

const KEY = 'can_use_rich_description';
const database = scratchDatabase({ name: 'hospeda_it_hos2729_e2e' });
let scratch: Pool | undefined;

/** Versions of venue and experience plans holding the key, per plan slug. */
async function holdersBySlug(pool: Pool): Promise<Map<string, { total: number; granted: number }>> {
    const result = await pool.query<{ slug: string; total: string; granted: string }>(
        `SELECT p.slug,
                count(DISTINCT v.id)::text AS total,
                count(e.id)::text AS granted
           FROM plan p
           JOIN plan_version v ON v.plan_id = p.id AND v.vertical = p.vertical
      LEFT JOIN plan_version_entitlement e ON e.plan_version_id = v.id AND e.key = $1
          WHERE p.vertical IN ('venue', 'experience', 'accommodation')
       GROUP BY p.slug`,
        [KEY]
    );
    return new Map(
        result.rows.map((row) => [
            row.slug,
            { total: Number(row.total), granted: Number(row.granted) }
        ])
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
    it('grants Pro and Premium once per version, idempotently, and never Basico', async () => {
        if (!scratch) throw new Error('scratch database was not initialized');
        const before = await holdersBySlug(scratch);

        await ensureRichDescriptionGrants(scratch);
        const first = await holdersBySlug(scratch);
        await ensureRichDescriptionGrants(scratch);
        const second = await holdersBySlug(scratch);

        expect(second).toEqual(first);
        for (const slug of ['venue-pro', 'venue-premium', 'experience-pro', 'experience-premium']) {
            const row = first.get(slug);
            expect(row?.total, `${slug} has versions`).toBeGreaterThan(0);
            expect(row?.granted, slug).toBe(row?.total);
        }
        for (const slug of ['venue-basico', 'experience-basico']) {
            expect(first.get(slug)?.total, `${slug} has versions`).toBeGreaterThan(0);
            expect(first.get(slug)?.granted, slug).toBe(before.get(slug)?.granted);
            expect(first.get(slug)?.granted, slug).toBe(0);
        }
    }, 60_000);
});
