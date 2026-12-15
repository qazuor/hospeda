import type { DrizzleClient } from '@repo/db';
import { getDb, initializeDb, resetDb, sql } from '@repo/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up } from '../../src/data-migrations/0219-hos-3065-video-link-all-plans.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

/** Expected public plans, independent of the migration's targeting list. */
const EXPECTED_PLANS = [
    'experience-basico',
    'experience-premium',
    'experience-pro',
    'venue-basico',
    'venue-premium',
    'venue-pro'
];

async function readVideoGrants(db: DrizzleClient) {
    const result = await db.execute<{
        slug: string;
        version_id: string;
        grant_id: string | null;
    }>(sql`
        select p.slug, pv.id as version_id, e.id as grant_id
        from plan_version pv
        join plan p on p.id = pv.plan_id and p.vertical = pv.vertical
        left join plan_version_entitlement e on e.plan_version_id = pv.id and e.key = 'can_embed_video'
        where p.vertical in ('venue', 'experience') and p.role is null
        order by p.slug, pv.id
    `);
    return result.rows;
}

describe('HOS-3065: additive video link grant', () => {
    let pool: Pool | undefined;

    beforeAll(() => {
        const connectionString = process.env.HOSPEDA_DATABASE_URL;
        if (!connectionString) throw new Error('Missing isolated integration database URL');
        pool = new Pool({ connectionString });
        resetDb();
        initializeDb(pool);
    });

    afterAll(async () => {
        await pool?.end();
        resetDb();
    });

    it('grants all current and historical tiers, preserving an existing row and doing nothing on rerun', async () => {
        const rollback = new Error('Roll back the test transaction');
        await expect(
            getDb().transaction(async (tx) => {
                // Arrange: add a historical version for every tier, with one pre-existing grant.
                const historical = await tx.execute<{ id: string; slug: string }>(sql`
                    with added as (
                        insert into plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause)
                        select id, vertical, 99, false, false, 0, false from plan
                        where vertical in ('venue', 'experience') and role is null
                        returning id, plan_id
                    )
                    select added.id, p.slug from added join plan p on p.id = added.plan_id
                `);
                expect(historical.rows.map(({ slug }) => slug).sort()).toEqual(EXPECTED_PLANS);
                const preHeld = historical.rows.find(({ slug }) => slug === 'venue-pro');
                if (!preHeld) throw new Error('The test needs the venue Pro historical version');
                await tx.execute(sql`
                    insert into plan_version_entitlement (id, plan_version_id, key)
                    values (gen_random_uuid(), ${preHeld.id}, 'can_embed_video')
                `);
                const before = await readVideoGrants(tx);
                const ctx = { db: tx } as SeedMigrationCtx;

                // Act
                const first = await up(ctx);
                const after = await readVideoGrants(tx);
                const second = await up(ctx);

                // Assert: verify grants by every version ID, including historical references.
                expect([...new Set(before.map(({ slug }) => slug))]).toEqual(EXPECTED_PLANS);
                expect(before.length).toBeGreaterThanOrEqual(12);
                expect(first.counts).toEqual({
                    entitlementsInserted: before.filter(({ grant_id }) => grant_id === null).length
                });
                expect(after).toEqual(
                    before.map((row) => ({ ...row, grant_id: row.grant_id ?? expect.any(String) }))
                );
                expect(second.counts).toEqual({ entitlementsInserted: 0 });
                expect(await readVideoGrants(tx)).toEqual(after);
                const setting = await tx.execute(sql`
                    select current_setting('hospeda.catalog_additive_grant', true) as value
                `);
                expect(setting.rows).toEqual([{ value: '' }]);
                throw rollback;
            })
        ).rejects.toBe(rollback);
    });
});
