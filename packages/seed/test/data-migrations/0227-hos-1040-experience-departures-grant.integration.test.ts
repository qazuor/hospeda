import { initializeDb, resetDb } from '@repo/db';
import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { grantExperienceDepartures } from '../../src/data-migrations/0227-hos-1040-experience-departures-grant.js';
import { scratchDatabase } from '../integration/support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos1040_departures' });
let pool: Pool;
let db: ReturnType<typeof initializeDb>;
beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = initializeDb(pool);
}, 600_000);
afterAll(async () => {
    resetDb();
    await pool?.end();
    await database.drop();
});

it('grants only the intended plans, can rerun, and applies the departure table migration', async () => {
    const first = await db.transaction(async (tx) => grantExperienceDepartures({ db: tx }));
    const second = await db.transaction(async (tx) => grantExperienceDepartures({ db: tx }));
    const { rows } =
        await pool.query(`select p.slug, l.value from plan p join plan_version pv on pv.plan_id = p.id
        join plan_version_entitlement e on e.plan_version_id = pv.id and e.key = 'manage_experience_departures'
        join plan_version_limit l on l.plan_version_id = pv.id and l.key = 'max_experience_departures'
        order by p.slug`);
    expect(first.counts).toEqual({ entitlementsInserted: 2, limitsInserted: 2 });
    expect(second.counts).toEqual({ entitlementsInserted: 0, limitsInserted: 0 });
    expect(rows).toEqual([
        { slug: 'experience-premium', value: UNLIMITED_LIMIT_VALUE },
        { slug: 'experience-pro', value: 5 }
    ]);
    const table = await pool.query(`select data_type from information_schema.columns
        where table_name = 'experience_departures' and column_name = 'starts_at'`);
    expect(table.rows).toEqual([{ data_type: 'timestamp with time zone' }]);
});
