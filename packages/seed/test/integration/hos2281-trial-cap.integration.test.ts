/**
 * HOS-2281 follow-up against a real migrated PostgreSQL database: the venue trial receives
 * the 2-notice monthly cap on every trial version, a second run inserts nothing, a conflicting
 * value is left untouched and no other plan nor any entitlement is touched.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up } from '../../src/data-migrations/0246-hos-2281-venue-notification-trial-cap.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2281_trialcap' });
const LIMIT_KEY = 'max_venue_event_notifications_per_month';
let pool: Pool;
let db: DrizzleClient;

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

const run = () =>
    db.transaction(async (tx) => up({ db: tx } as unknown as Parameters<typeof up>[0]));

async function versions() {
    const { rows } = await pool.query<{ version_id: string; slug: string }>(
        `SELECT pv.id AS version_id, p.slug
           FROM plan_version pv JOIN plan p ON p.id = pv.plan_id AND p.vertical = pv.vertical
          WHERE pv.vertical = 'venue' AND p.slug IN ('venue-basico', 'venue-pro', 'venue-premium', 'trial')`
    );
    return rows;
}

async function limitValues(versionId: string): Promise<number[]> {
    const { rows } = await pool.query<{ value: number }>(
        'SELECT value FROM plan_version_limit WHERE plan_version_id = $1 AND key = $2',
        [versionId, LIMIT_KEY]
    );
    return rows.map(({ value }) => value);
}

async function entitlementTotal(): Promise<number> {
    const { rows } = await pool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM plan_version_entitlement'
    );
    return Number(rows[0]?.count ?? 0);
}

describe('0246 — venue trial notice cap on a real database', () => {
    it('caps every trial version at 2, keeps a conflict, is idempotent and touches nothing else', async () => {
        // Arrange
        const all = await versions();
        const trial = all.filter(({ slug }) => slug === 'trial');
        const others = all.filter(({ slug }) => slug !== 'trial');
        const conflictVersion = trial[0]?.version_id;
        if (!conflictVersion) throw new Error('Missing trial version');
        await db.transaction(async (tx) => {
            await tx.execute(
                sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2281-TEST', true)`
            );
            await tx.execute(sql`
                insert into plan_version_limit (id, plan_version_id, key, value)
                values (gen_random_uuid(), ${conflictVersion}::uuid, ${LIMIT_KEY}::text, 9)
            `);
        });
        const entitlementsBefore = await entitlementTotal();

        // Act
        const first = await run();
        const second = await run();

        // Assert
        for (const { version_id } of trial) {
            expect(await limitValues(version_id)).toEqual([version_id === conflictVersion ? 9 : 2]);
        }
        for (const { version_id } of others) expect(await limitValues(version_id)).toEqual([]);
        expect(first.counts).toEqual({
            versionsGranted: trial.length - 1,
            limitsInserted: trial.length - 1,
            conflicts: 1
        });
        expect(second.counts).toEqual({ versionsGranted: 0, limitsInserted: 0, conflicts: 1 });
        expect(await entitlementTotal()).toBe(entitlementsBefore);
    });
});
